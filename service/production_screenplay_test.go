package service

import (
    "strings"
    "testing"
    "github.com/tigerowo/infinite-canvas/model"
)

func TestProductionScreenplayReferencesAndRendering(t *testing.T) {
    makeDoc := func() model.ProductionDocument {
        return model.ProductionDocument{ProductionProject:model.ProductionProject{ID:"p",WorkspaceID:"root",Title:"剧本",Revision:1}, Assets:[]model.ProductionAsset{{ID:"actor",Kind:"character",Title:"小雨"}}, Scenes:[]model.ProductionScene{{ID:"scene",EpisodeID:"episode",Title:"海边"}}, Episodes:[]model.ProductionEpisode{{ID:"episode",Title:"第一集",Script:"stale",Elements:[]model.ProductionScriptElement{{ID:"heading",Type:"scene_heading",SceneID:"scene"},{ID:"character",Type:"character",CharacterID:"actor",Extension:"画外音"},{ID:"dialogue",Type:"dialogue",Text:"我回来了。"}}}}}
    }
    doc:=makeDoc(); if err:=normalizeProduction(&doc);err!=nil { t.Fatal(err) }
    if doc.Episodes[0].Script!="【场景】海边\n\n小雨（画外音）：\n\n我回来了。" { t.Fatalf("derived script: %s",doc.Episodes[0].Script) }
    for _, change:=range []func(*model.ProductionDocument){
        func(d *model.ProductionDocument){d.Episodes[0].Elements[0].SceneID="missing"},
        func(d *model.ProductionDocument){d.Episodes[0].Elements[1].CharacterID="missing"},
        func(d *model.ProductionDocument){d.Episodes[0].Elements[2].ID="actor"},
        func(d *model.ProductionDocument){d.Episodes[0].Elements[2].Type="unknown"},
        func(d *model.ProductionDocument){d.Episodes[0].Elements[2].SceneID="scene"},
        func(d *model.ProductionDocument){d.Episodes[0].Elements[2].Text=strings.Repeat("字",20001)},
    } { invalid:=makeDoc(); change(&invalid); if normalizeProduction(&invalid)==nil {t.Fatal("invalid screenplay accepted")} }
}

func TestProductionTimelineSourceRangeAndTrackRoles(t *testing.T) {
    doc:=model.ProductionDocument{ProductionProject:model.ProductionProject{ID:"p",WorkspaceID:"root",Title:"剪辑",Revision:1},Episodes:[]model.ProductionEpisode{{ID:"ep",Title:"分集",Delivery:&model.ProductionDeliveryEdit{OriginalGain:1,LockedTracks:[]string{"main","dialogue"},AudioTracks:[]model.ProductionAudioTrack{{ID:"audio",Role:"dialogue",Label:"配音",StorageKey:"server:audio",DurationSeconds:2,Gain:1}}}}},Shots:[]model.ProductionShot{{ID:"shot",EpisodeID:"ep",Title:"片段",Seconds:3,SourceStartSeconds:1.5,Status:"draft"}}}
    if err:=normalizeProduction(&doc);err!=nil {t.Fatal(err)}; if err:=validateProductionDelivery(doc);err!=nil {t.Fatal(err)}
    doc.Shots[0].SourceStartSeconds=-1; if normalizeProduction(&doc)==nil {t.Fatal("negative source offset accepted")}
    doc.Episodes[0].Delivery.AudioTracks[0].Role="unknown"; if validateProductionDelivery(doc)==nil {t.Fatal("invalid role accepted")}
    args:=renderClipArgs("source.mp4","output.mp4",productionRenderClip{Kind:"video",Seconds:3,SourceStartSeconds:1.5},true)
    joined:=strings.Join(args," "); if !strings.Contains(joined,"-ss 1.500000 -i source.mp4") {t.Fatalf("source seek was not passed to ffmpeg: %s",joined)}
    image:=renderClipArgs("source.png","output.mp4",productionRenderClip{Kind:"image",Seconds:3,SourceStartSeconds:1.5},false)
    if strings.Contains(strings.Join(image," "),"-ss") {t.Fatal("still image incorrectly seeks a source timeline")}
}
