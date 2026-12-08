package service

import (
	"math/rand/v2"
	"net/url"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
)

// Only generation dispatch advances this process-local cursor. Configuration,
// catalog discovery and quotes always use the first enabled credential.
var channelKeyCursors = struct {
	sync.Mutex
	items map[string]struct{ signature string; next uint64 }
}{items: make(map[string]struct{ signature string; next uint64 })}

func activeChannelKeys(ch model.ModelChannel) []model.ModelChannelKey {
	if len(ch.Keys)==0 {
		if ch.APIKey!="" { return []model.ModelChannelKey{{APIKey:ch.APIKey,Enabled:true}} }
		return nil
	}
	return slices.DeleteFunc(slices.Clone(ch.Keys),func(key model.ModelChannelKey)bool{return !key.Enabled||key.APIKey==""})
}

func previewChannelKey(ch model.ModelChannel) model.ModelChannel {
	keys:=activeChannelKeys(ch)
	ch.APIKey=""
	if len(keys)>0 { ch.APIKey=keys[0].APIKey }
	return ch
}

// SelectModelChannelDispatch freezes one key for the entire execution, including
// asynchronous polling. Call only after validation and credit authorization.
func SelectModelChannelDispatch(ch model.ModelChannel) model.ModelChannel {
	if ch.KeySelected { return ch }
	keys:=activeChannelKeys(ch)
	ch.APIKey="";ch.SelectedKeyID="";ch.KeySelected=true
	if len(keys)==0 { return ch }
	i:=0
	if len(keys)>1 {
		if ch.KeyStrategy=="random" { i=rand.IntN(len(keys)) } else {
			ids:=make([]string,len(keys));for j,key:=range keys{ids[j]=key.ID}
			signature:=gatewayHash([]any{ch.Protocol,ch.BaseURL,ids})
			channelKeyCursors.Lock()
			cursor:=channelKeyCursors.items[ch.ID]
			if cursor.signature!=signature { cursor.signature=signature;cursor.next=0 }
			i=int(cursor.next%uint64(len(keys)));cursor.next++
			channelKeyCursors.items[ch.ID]=cursor
			channelKeyCursors.Unlock()
		}
	}
	ch.APIKey,ch.SelectedKeyID=keys[i].APIKey,keys[i].ID
	ch.Keys=nil // Executions retain only their own credential, never the whole pool.
	return ch
}

func hideChannelKeys(ch model.ModelChannel) model.ModelChannel {
	ch.Keys=slices.Clone(ch.Keys)
	ch.HasAPIKey=ch.APIKey!=""
	for i:=range ch.Keys { ch.Keys[i].HasAPIKey=ch.Keys[i].APIKey!="";ch.HasAPIKey=ch.HasAPIKey||ch.Keys[i].HasAPIKey;ch.Keys[i].APIKey="" }
	ch.APIKey,ch.UploadAPIKey="",""
	return ch
}

func prepareChannelKeys(ch *model.ModelChannel, old model.ModelChannel) error {
	ch.Group=strings.TrimSpace(ch.Group)
	if len(ch.Group)>64||strings.ContainsFunc(ch.Group,unicode.IsControl){return safeMessageError{message:"渠道分组最多 64 字节，不能包含控制字符"}}
	if ch.KeyStrategy==""{ch.KeyStrategy="round-robin"}
	if ch.KeyStrategy!="round-robin"&&ch.KeyStrategy!="random"{return safeMessageError{message:"密钥调度仅支持轮询或随机"}}
	if len(ch.Keys)>100{return safeMessageError{message:"每个渠道最多配置 100 个 API Key"}}
	target,_:=url.Parse(ch.BaseURL);previous,_:=url.Parse(old.BaseURL)
	same:=old.ID==ch.ID&&old.Protocol==ch.Protocol&&target!=nil&&previous!=nil&&target.Scheme==previous.Scheme&&strings.EqualFold(target.Host,previous.Host)
	keep:=func(value, saved string)(string,error){
		if !utf8.ValidString(value)||strings.ContainsFunc(value,unicode.IsControl){return "",safeMessageError{message:"API Key 格式无效"}}
		value=strings.TrimSpace(value)
		if value==""&&saved!="" { if !same{return "",safeMessageError{message:"更换渠道站点或协议后须重新填写 API Key"}};value=saved }
		if len(value)>8192||strings.ContainsFunc(value,unicode.IsControl){return "",safeMessageError{message:"API Key 格式无效"}}
		return value,nil
	}
	if len(ch.Keys)==0 {
		var err error;ch.APIKey,err=keep(ch.APIKey,old.APIKey);if err!=nil{return err}
	} else {
		ch.Keys=slices.Clone(ch.Keys)
		seenIDs,seenValues:=map[string]bool{},map[string]bool{}
		for i:=range ch.Keys {
			key:=&ch.Keys[i];key.ID=strings.TrimSpace(key.ID);key.Name=strings.TrimSpace(key.Name);key.HasAPIKey=false
			if !modelAccessChannelID.MatchString(key.ID)||key.Name==""||len(key.Name)>120||strings.ContainsFunc(key.Name,unicode.IsControl){return safeMessageError{message:"每条密钥须有唯一 ID 和不超过 120 字节的名称"}}
			if seenIDs[key.ID]{return safeMessageError{message:"密钥 ID 重复"}};seenIDs[key.ID]=true
			saved:="";for _,candidate:=range old.Keys{if candidate.ID==key.ID{saved=candidate.APIKey;break}}
			var err error;key.APIKey,err=keep(key.APIKey,saved);if err!=nil{return err}
			if key.APIKey==""{return safeMessageError{message:"新增密钥须填写 API Key"}}
			if seenValues[key.APIKey]{return safeMessageError{message:"同一渠道不能添加重复 API Key"}};seenValues[key.APIKey]=true
		}
		ch.APIKey=""
	}
	if ch.Enabled&&len(activeChannelKeys(*ch))==0{return safeMessageError{message:"启用渠道前须配置至少一条有效且启用的 API Key"}}
	ch.HasAPIKey=false;ch.SelectedKeyID="";ch.KeySelected=false
	return nil
}
