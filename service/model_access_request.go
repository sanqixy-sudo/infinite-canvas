package service

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"math/big"
	"math"
	"strconv"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

// Resolve routing and enforce administrator capabilities before any charge or upstream call.
func PreparePublishedModelRequest(channel model.ModelChannel, endpoint string, body []byte, contentType string)([]byte,string,string,error){
	m:=channel.PublishedModel
	if m==nil{return nil,contentType,"",publishedModelError("发布模型不可用")}
	expected:=map[string]string{"chat":"/chat/completions","responses":"/responses","images":"/images/generations","speech":"/audio/speech"}[m.APIMode]
	if endpoint!=expected && !(m.Kind=="image"&&m.APIMode=="images"&&endpoint=="/images/edits"&&m.Capabilities.ImageEdit){return nil,contentType,"",publishedModelError("该模型不支持此请求入口")}
	if m.Kind=="video"{return nil,contentType,"",publishedModelError("视频须通过报价和任务入口提交")}
	mediaType,params,_:=mime.ParseMediaType(contentType)
	if mediaType=="multipart/form-data"{
		if m.Kind!="image"||endpoint!="/images/edits"||IsGeminiChannel(channel){return nil,contentType,"",publishedModelError("该模型不支持文件表单")}
		var out bytes.Buffer;writer:=multipart.NewWriter(&out);reader:=multipart.NewReader(bytes.NewReader(body),params["boundary"]);images:=0;fields:=map[string]any{}
		for {part,err:=reader.NextPart();if err==io.EOF{break};if err!=nil{return nil,contentType,"",publishedModelError("图片表单无效")};name:=part.FormName();if name=="image"||name=="image[]"{images++};if part.FileName()==""{value,err:=io.ReadAll(part);if err!=nil{return nil,contentType,"",err};if _,exists:=fields[name];exists{return nil,contentType,"",publishedModelError("表单参数重复")};fields[name]=string(value);continue};dest,err:=writer.CreatePart(part.Header);if err!=nil{return nil,contentType,"",err};if _,err=io.Copy(dest,part);err!=nil{return nil,contentType,"",err}}
		if images==0||images>m.Capabilities.MaxImages{return nil,contentType,"",publishedModelError("参考图片数量超出模型限制")}
		fields["model"]=m.UpstreamModel;applyPublishedRequestOptions(fields,*m)
		for name,value:=range fields{switch v:=value.(type){case string:if err:=writer.WriteField(name,v);err!=nil{return nil,contentType,"",err};case bool:if err:=writer.WriteField(name,strconv.FormatBool(v));err!=nil{return nil,contentType,"",err}}}
		if err:=writer.Close();err!=nil{return nil,contentType,"",err};return out.Bytes(),writer.FormDataContentType(),m.UpstreamModel,nil
	}
	var request map[string]any
	if json.Unmarshal(body,&request)!=nil||request==nil{return nil,contentType,"",publishedModelError("请求须为 JSON 对象")}
	if translated,err:=ReadParameterTranslationInput(body);err!=nil{return nil,contentType,"",err}else if translated!=nil{if translated.Kind!=m.Kind{return nil,contentType,"",publishedModelError("高级转译类型与发布模型不一致")};if count,ok:=translated.Variables["count"];ok{n,valid:=count.(float64);if !valid||n<1||n>100||math.Trunc(n)!=n{return nil,contentType,"",publishedModelError("生成数量须为 1 到 100 的整数")};request["n"]=n}}
	images:=publishedImageCount(request)
	if images>0&&(m.Kind=="text"&&!m.Capabilities.Vision||m.Kind=="image"&&!m.Capabilities.ImageEdit||images>m.Capabilities.MaxImages){return nil,contentType,"",publishedModelError("该模型不支持这些参考图片")}
	if m.Kind=="text"{
		if (hasPublishedOption(request,"tools")||hasPublishedOption(request,"functions")||hasPublishedOption(request,"tool_choice"))&&!m.Capabilities.Tools{return nil,contentType,"",publishedModelError("该文字模型未开放工具调用")}
		if hasPublishedOption(request,"response_format")&&!m.Capabilities.StructuredOutput{return nil,contentType,"",publishedModelError("该文字模型未开放结构化输出")}
		if text,ok:=request["text"].(map[string]any);ok&&hasPublishedOption(text,"format")&&!m.Capabilities.StructuredOutput{return nil,contentType,"",publishedModelError("该文字模型未开放结构化输出")}
		if generation,ok:=request["generationConfig"].(map[string]any);ok&&!m.Capabilities.StructuredOutput{for _,key:=range []string{"responseFormat","responseMimeType","responseSchema","responseJsonSchema"}{if hasPublishedOption(generation,key){return nil,contentType,"",publishedModelError("该文字模型未开放结构化输出")}}}
	}
	request["model"]=m.UpstreamModel
	if IsGeminiChannel(channel){applyPublishedGeminiOptions(request,*m)}else{applyPublishedRequestOptions(request,*m)}
	encoded,err:=json.Marshal(request);return encoded,"application/json",m.UpstreamModel,err
}

func hasPublishedOption(request map[string]any,key string)bool{
	value,ok:=request[key];if !ok||value==nil{return false};if list,ok:=value.([]any);ok{return len(list)>0};return true
}

func publishedImageCount(value any)int{
	switch v:=value.(type){
	case []any:total:=0;for _,item:=range v{total+=publishedImageCount(item)};return total
	case map[string]any:
		if kind,_:=v["type"].(string);kind=="image_url"||kind=="input_image"||kind=="image"{return 1}
		for _,key:=range []string{"inlineData","inline_data","fileData","file_data"}{if data,ok:=v[key].(map[string]any);ok{mimeType,_:=data["mimeType"].(string);if mimeType==""{mimeType,_=data["mime_type"].(string)};if strings.HasPrefix(mimeType,"image/"){return 1}}}
		total:=0;for key,item:=range v{switch key{case "generationConfig","generation_config","image_config","response_format","responseFormat","tools":continue};if key=="image"||key=="images"{switch x:=item.(type){case string:if x!=""{total++};case []any:total+=len(x);case map[string]any:total++};continue};total+=publishedImageCount(item)};return total
	};return 0
}

func applyPublishedRequestOptions(request map[string]any,m model.PublishedModel){
	opts:=m.RequestOptions
	if m.Kind=="image"{
		target:=request
		if m.APIMode=="responses"{target=nil;for _,item:=range requestList(request["tools"]){if tool,ok:=item.(map[string]any);ok&&tool["type"]=="image_generation"{applyPublishedImageOptions(tool,opts,false)}}}else if m.APIMode=="chat"{target=nil;image:=requestObject(request,"image_config");applyPublishedAspectOptions(image,opts,"aspect_ratio","image_size")}
		if target!=nil{applyPublishedImageOptions(target,opts,true)}else{delete(request,"quality");delete(request,"size");delete(request,"response_format")}
	}
	if opts.Stream!=nil{request["stream"]=*opts.Stream;if !*opts.Stream{delete(request,"partial_images")}}
	if m.Kind=="text"&&opts.MaxTokens>0{key:="max_tokens";if m.APIMode=="responses"{key="max_output_tokens"};request[key]=opts.MaxTokens;delete(request,"max_completion_tokens")}
}

func requestList(value any)[]any{list,_:=value.([]any);return list}
func requestObject(parent map[string]any,key string)map[string]any{value,ok:=parent[key].(map[string]any);if !ok{value=map[string]any{};parent[key]=value};return value}
func applyPublishedImageOptions(request map[string]any,opts model.ModelRequestOptions,format bool){if opts.SendQuality!=nil&&!*opts.SendQuality{delete(request,"quality")}else if opts.Quality!=""{request["quality"]=opts.Quality};if opts.Size!=""{request["size"]=opts.Size};if format&&opts.ResponseFormat!=""{request["response_format"]=opts.ResponseFormat}}
func applyPublishedAspectOptions(image map[string]any,opts model.ModelRequestOptions,ratioKey,sizeKey string){
	if opts.Size!=""{parts:=strings.Split(opts.Size,"x");if len(parts)==2{w,_:=strconv.ParseInt(parts[0],10,64);h,_:=strconv.ParseInt(parts[1],10,64);divisor:=new(big.Int).GCD(nil,nil,big.NewInt(w),big.NewInt(h)).Int64();if divisor>0{image[ratioKey]=strconv.FormatInt(w/divisor,10)+":"+strconv.FormatInt(h/divisor,10)};if max(w,h)<=1024{image[sizeKey]="1K"}else if max(w,h)<=2048{image[sizeKey]="2K"}else{image[sizeKey]="4K"}}}
	if opts.SendQuality!=nil&&!*opts.SendQuality{delete(image,sizeKey)}else if size:=map[string]string{"low":"1K","standard":"1K","1k":"1K","medium":"2K","hd":"2K","2k":"2K","high":"4K","4k":"4K"}[strings.ToLower(opts.Quality)];size!=""{image[sizeKey]=size}
}
func applyPublishedGeminiOptions(request map[string]any,m model.PublishedModel){
	for _,key:=range []string{"size","quality","response_format","max_tokens","max_output_tokens","max_completion_tokens"}{delete(request,key)}
	if m.Kind=="text"&&m.RequestOptions.MaxTokens>0{requestObject(request,"generationConfig")["maxOutputTokens"]=m.RequestOptions.MaxTokens}
	if m.Kind=="image"{generation:=requestObject(request,"generationConfig");applyPublishedAspectOptions(requestObject(requestObject(generation,"responseFormat"),"image"),m.RequestOptions,"aspectRatio","imageSize");delete(generation,"imageConfig")}
	if m.RequestOptions.Stream!=nil{request["stream"]=*m.RequestOptions.Stream}
}
