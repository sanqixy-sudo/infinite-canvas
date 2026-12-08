package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const GatewayMediaLimit int64 = 256 << 20
const gatewayMediaLifetime = 72 * time.Hour
var gatewayMediaMu sync.Mutex
var gatewayMediaCleanupMu sync.Mutex
var gatewayMediaCleanupAfter string
var gatewayMediaCleanupOnce sync.Once

type gatewayMediaClaims struct { MIME string `json:"mime"`; jwt.RegisteredClaims }
type gatewayMediaObject struct { ProviderID string `json:"providerId"`; Endpoint string `json:"endpoint"`; Bucket string `json:"bucket"`; Key string `json:"key"` }

func gatewayMediaDir() string { return filepath.Join(filepath.Dir(config.Cfg.LocalStorageDir),"gateway-inputs") }

func StartGatewayMediaCleanup() {
	gatewayMediaCleanupOnce.Do(func(){go func(){
		for {
			cleanupGatewayMedia(context.Background())
			time.Sleep(time.Hour)
		}
	}()})
}

// Run remote deletions in the background without holding the upload lock.
func cleanupGatewayMedia(ctx context.Context) {
	if !gatewayMediaCleanupMu.TryLock() { return }
	defer gatewayMediaCleanupMu.Unlock()
	ctx,cancel:=context.WithTimeout(ctx,20*time.Second);defer cancel()
	dir:=gatewayMediaDir();entries,_:=os.ReadDir(dir)
	start:=sort.Search(len(entries),func(i int)bool{return entries[i].Name()>gatewayMediaCleanupAfter})
	for i:=range entries {
		if ctx.Err()!=nil { return }
		e:=entries[(start+i)%len(entries)];gatewayMediaCleanupAfter=e.Name()
		if e.IsDir() || strings.HasSuffix(e.Name(),".r2.json") { continue }
		info,err:=e.Info();if err==nil && time.Since(info.ModTime())>gatewayMediaLifetime { removeGatewayMedia(ctx,filepath.Join(dir,e.Name())) }
	}
}

func UploadGatewayMedia(ctx context.Context, file multipart.File, header *multipart.FileHeader,modelIDs ...string) (map[string]any,error) {
	user,err:=commerceUser(ctx,false);if err!=nil{return nil,err}
	s,err:=repository.GetSettings();if err!=nil{return nil,err}
	storage:=normalizePrivateStorageSetting(s.Private.Storage)
	var provider model.StorageProvider
	var base *url.URL
	if storage.Mode=="r2" {
		provider,err=selectStorageProvider(storage);if err!=nil{return nil,safeMessageError{message:"管理员须配置并启用 R2 / S3 存储"}}
		public,parseErr:=url.Parse(provider.PublicBaseURL)
		if parseErr!=nil || public==nil || public.Host=="" || public.Scheme!="https" || public.User!=nil || public.RawQuery!="" || public.Fragment!="" { return nil,safeMessageError{message:"管理员须在 R2 / S3 存储中配置公开可读的完整 HTTPS 域名"} }
	} else {
		modelID:="";if len(modelIDs)>0{modelID=modelIDs[0]};_,channel,resolveErr:=resolvePublishedModel(s,modelID,"");if resolveErr!=nil{return nil,resolveErr}
		base,err=url.Parse(channel.MediaBaseURL)
		if err!=nil || base==nil || base.Host=="" || base.Scheme!="https" { return nil,safeMessageError{message:"本地存储须配置可由上游读取的画布 HTTPS 地址；使用 R2 时无需填写此项"} }
	}
	if header.Size<=0 || header.Size>GatewayMediaLimit { return nil,safeMessageError{message:"临时参考素材须小于 256 MB"} }
	prefix:=make([]byte,512); n,readErr:=file.Read(prefix)
	if readErr!=nil && readErr!=io.EOF{return nil,readErr}
	mime:=http.DetectContentType(prefix[:n])
	allowed:=map[string]bool{"image/jpeg":true,"image/png":true,"image/webp":true,"image/gif":true,"video/mp4":true,"video/webm":true,"video/quicktime":true,"audio/mpeg":true,"audio/wave":true,"audio/wav":true,"audio/x-wav":true,"audio/ogg":true,"application/ogg":true,"audio/mp4":true}
	if !allowed[mime] { return nil,safeMessageError{message:"请上传常见图片、MP4/WebM 视频或 MP3/WAV/OGG 音频文件"} }
	if _,err=file.Seek(0,io.SeekStart);err!=nil{return nil,err}
	gatewayMediaMu.Lock();locked:=true;defer func(){if locked{gatewayMediaMu.Unlock()}}()
	dir:=gatewayMediaDir();if err=os.MkdirAll(dir,0700);err!=nil{return nil,err}
	owner:=gatewayHash(user.ID)[:24]+"_"
	entries,err:=os.ReadDir(dir);if err!=nil{return nil,err}
	var used int64
	for _,e:=range entries { if e.IsDir() || strings.HasSuffix(e.Name(),".r2.json"){continue}; info,eerr:=e.Info();if eerr!=nil{continue};if strings.HasPrefix(e.Name(),owner){used+=info.Size()} }
	if used+header.Size>1<<30 { return nil,safeMessageError{message:"临时参考素材已达 1 GB，请等待临时文件过期后重试"} }
	id:=owner+newID("ref")
	path:=filepath.Join(dir,id)
	out,err:=os.OpenFile(path,os.O_WRONLY|os.O_CREATE|os.O_EXCL,0600);if err!=nil{return nil,err}
	size,copyErr:=io.Copy(out,io.LimitReader(file,GatewayMediaLimit+1));closeErr:=out.Close()
	if copyErr!=nil || closeErr!=nil || size!=header.Size || size>GatewayMediaLimit { _=os.Remove(path);return nil,errors.New("临时文件写入未完成") }
	gatewayMediaMu.Unlock();locked=false
	expires:=time.Now().Add(gatewayMediaLifetime)
	if storage.Mode=="r2" {
		publicURL,uploadErr:=uploadGatewayMediaObject(ctx,provider,id,path,mime,prefix[:n])
		if uploadErr!=nil{return nil,uploadErr}
		return map[string]any{"url":publicURL,"expiresAt":expires.Format(time.RFC3339)},nil
	}
	claims:=gatewayMediaClaims{MIME:mime,RegisteredClaims:jwt.RegisteredClaims{Subject:id,Audience:jwt.ClaimStrings{"gateway-media"},ExpiresAt:jwt.NewNumericDate(expires)}}
	token,err:=jwt.NewWithClaims(jwt.SigningMethodHS256,claims).SignedString([]byte(config.Cfg.JWTSecret));if err!=nil{_=os.Remove(path);return nil,err}
	return map[string]any{"url":strings.TrimRight(base.String(),"/")+"/api/model-gateway/media/"+url.PathEscape(id)+"/content?token="+url.QueryEscape(token),"expiresAt":expires.Format(time.RFC3339)},nil
}

// 临时对象沿用本地暂存文件的配额和寿命；旁车文件只记录对象位置，不保存存储密钥。
func uploadGatewayMediaObject(ctx context.Context,provider model.StorageProvider,id,path,mime string,prefix []byte)(string,error){
	var key string
	err:=func()error{
		storageProviderLocationsMu.Lock();defer storageProviderLocationsMu.Unlock()
		settings,err:=repository.GetSettings();if err!=nil{return err}
		storage:=normalizePrivateStorageSetting(settings.Private.Storage)
		found:=false
		for _,current:=range storage.Providers {
			if storage.Mode=="r2" && current.ID==provider.ID && current.Type==model.StorageProviderTypeS3 && current.Endpoint==provider.Endpoint && current.Bucket==provider.Bucket && current.Enabled && storageProviderConfigured(current) { provider=current;found=true;break }
		}
		if !found{return safeMessageError{message:"参考素材存储配置已变更，请重新提交"}}
		key=strings.TrimLeft(strings.Trim(provider.PathPrefix,"/")+"/gateway-inputs/"+id+extensionForContentType(mime),"/")
		data,err:=json.Marshal(gatewayMediaObject{ProviderID:provider.ID,Endpoint:provider.Endpoint,Bucket:provider.Bucket,Key:key});if err!=nil{return err}
		if err=os.WriteFile(path+".r2.json",data,0600);err!=nil{_=os.Remove(path+".r2.json");return err}
		return nil
	}()
	if err!=nil{_=os.Remove(path);return "",err}
	ok:=false
	defer func(){if !ok{cleanupCtx,cancel:=context.WithTimeout(context.Background(),20*time.Second);defer cancel();removeGatewayMedia(cleanupCtx,path)}}()
	file,err:=os.Open(path);if err!=nil{return "",err};defer file.Close()
	info,err:=file.Stat();if err!=nil{return "",err}
	req,err:=newS3Request(http.MethodPut,provider,key,file,info.Size());if err!=nil{return "",safeMessageError{message:"参考素材存储配置无效"}}
	req.Header.Set("Content-Type",mime)
	response,err:=SafeProxyHTTPClient().Do(req.WithContext(ctx))
	if err!=nil{return "",safeMessageError{message:"参考素材上传 R2 / S3 失败，请检查存储连接"}}
	status:=response.StatusCode;_=response.Body.Close()
	if status<200 || status>=300{return "",safeMessageError{message:fmt.Sprintf("参考素材上传 R2 / S3 返回 HTTP %d",status)}}
	publicURL:=objectURL(provider,key)
	checkCtx,cancel:=context.WithTimeout(ctx,20*time.Second);defer cancel()
	check,err:=http.NewRequestWithContext(checkCtx,http.MethodGet,publicURL,nil);if err!=nil{return "",safeMessageError{message:"参考素材公开地址无效"}}
	check.Header.Set("Range",fmt.Sprintf("bytes=0-%d",len(prefix)-1))
	check.Header.Set("User-Agent","Xiaomeng-Canvas/1.0")
	read,err:=SafeProxyHTTPClient().Do(check)
	if err!=nil{return "",safeMessageError{message:"参考素材已上传，但公开直链无法匿名读取，请检查 R2 公开域名与访问规则"}}
	defer read.Body.Close()
	if read.StatusCode!=http.StatusOK && read.StatusCode!=http.StatusPartialContent{return "",safeMessageError{message:fmt.Sprintf("参考素材公开直链返回 HTTP %d，请检查 R2 域名绑定与访问规则",read.StatusCode)}}
	actual,err:=io.ReadAll(io.LimitReader(read.Body,int64(len(prefix))))
	if err!=nil || !bytes.Equal(actual,prefix){return "",safeMessageError{message:"参考素材直链内容与上传文件不一致，请检查公开域名配置"}}
	ok=true
	return publicURL,nil
}

func removeGatewayMedia(ctx context.Context,path string)bool{
	data,err:=os.ReadFile(path+".r2.json")
	if err==nil {
		var object gatewayMediaObject
		if json.Unmarshal(data,&object)!=nil{return false}
		settings,err:=repository.GetSettings();if err!=nil{return false}
		found:=false
		for _,provider:=range normalizePrivateStorageSetting(settings.Private.Storage).Providers {
			if provider.ID==object.ProviderID && provider.Endpoint==object.Endpoint && provider.Bucket==object.Bucket && provider.Type==model.StorageProviderTypeS3 {
				if err=deleteS3ObjectWithContext(ctx,provider,object.Key);err!=nil{log.Printf("gateway media object cleanup failed provider=%s",provider.ID);return false}
				found=true;break
			}
		}
		if !found{return false}
		gatewayMediaMu.Lock();defer gatewayMediaMu.Unlock()
		if err=os.Remove(path+".r2.json");err!=nil{return false}
	} else if !errors.Is(err,os.ErrNotExist){return false} else {gatewayMediaMu.Lock();defer gatewayMediaMu.Unlock()}
	err=os.Remove(path)
	return err==nil || errors.Is(err,os.ErrNotExist)
}

func OpenGatewayMedia(id,token string)(*os.File,string,error){
	if id=="" || filepath.Base(id)!=id || strings.ContainsAny(id,"/\\") {return nil,"",errors.New("无效文件")}
	var claims gatewayMediaClaims
	_,err:=jwt.ParseWithClaims(token,&claims,func(_ *jwt.Token)(any,error){return []byte(config.Cfg.JWTSecret),nil},jwt.WithValidMethods([]string{"HS256"}),jwt.WithAudience("gateway-media"),jwt.WithExpirationRequired())
	if err!=nil || claims.Subject!=id{return nil,"",errors.New("临时素材链接已过期或无效")}
	f,err:=os.Open(filepath.Join(gatewayMediaDir(),id));return f,claims.MIME,err
}

func GatewayVideoContent(ctx context.Context,id,byteRange string)(*http.Response,bool,error){
	user,err:=commerceUser(ctx,false);if err!=nil{return nil,false,err}
	task,found,err:=repository.GetUserVideoTask(user.ID,id)
	if err!=nil || !found || task.GatewaySnapshot==""{return nil,false,err}
	if task.Status!="completed" || task.VideoURL==""{return nil,true,errors.New("视频结果尚未就绪")}
	req,err:=http.NewRequestWithContext(ctx,http.MethodGet,task.VideoURL,nil);if err!=nil{return nil,true,err}
	if byteRange!=""{req.Header.Set("Range",byteRange)}
	response,err:=SafeProxyHTTPClient().Do(req)
	return response,true,err
}
