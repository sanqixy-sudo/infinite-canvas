package service

import (
	"strings"
	"github.com/tigerowo/infinite-canvas/model"
)

// Adapted from Reveric screenplay_element.dart/render.dart (AGPL-3.0 + NOTICES).
// Copyright (c) 2026 looplj and contributors.
// References are resolved against this account's production document only.
func normalizeProductionScreenplay(doc *model.ProductionDocument, checkID func(*string, string) error) error {
	characters, scenes, sceneEpisodes := map[string]string{}, map[string]string{}, map[string]string{}
	for _, asset := range doc.Assets { if asset.Kind == "character" { characters[asset.ID] = asset.Title } }
	for _, scene := range doc.Scenes { scenes[scene.ID], sceneEpisodes[scene.ID] = scene.Title, scene.EpisodeID }
	for i := range doc.Episodes {
		ep := &doc.Episodes[i]
		if ep.Elements == nil { continue }
		if len(ep.Elements) > 1000 { return productionError("每集最多 1000 个剧本元素") }
		lines := []string{}
		for j := range ep.Elements {
			e := &ep.Elements[j]
			if err := checkID(&e.ID, "剧本元素"); err != nil { return err }
			if err := productionBodyText(e.Text, "剧本元素正文", 20000); err != nil { return err }
			if err := productionText(&e.Extension, "角色括注", 180, false); err != nil { return err }
			if e.Type != "scene_heading" && e.SceneID != "" { return productionError("只有场景元素可关联场次") }
			if e.Type != "character" && (e.CharacterID != "" || e.Extension != "") { return productionError("只有角色元素可关联角色") }
			line := e.Text
			switch e.Type {
			case "scene_heading":
				if e.Text != "" || sceneEpisodes[e.SceneID] != ep.ID { return productionError("剧本场景须关联本集已有场次") }
				line = "【场景】" + scenes[e.SceneID]
			case "character":
				if e.Text != "" || characters[e.CharacterID] == "" { return productionError("剧本角色须关联本项目角色资产") }
				line = characters[e.CharacterID]; if e.Extension != "" { line += "（" + e.Extension + "）" }; line += "："
			case "action": line = "△ " + e.Text
			case "parenthetical":
				line = strings.TrimSpace(line)
				if !((strings.HasPrefix(line, "（") && strings.HasSuffix(line, "）")) || (strings.HasPrefix(line, "(") && strings.HasSuffix(line, ")"))) { line = "（" + line + "）" }
			case "transition": line = "【转场】" + e.Text
			case "subtitle": line = "【字幕】" + e.Text
			case "note": line = "[[" + e.Text + "]]"
			case "dialogue":
			default: return productionError("剧本元素类型无效")
			}
			lines = append(lines, line)
		}
		ep.Script = strings.Join(lines, "\n\n")
		if err := productionBodyText(ep.Script, "单集剧本", 100000); err != nil { return err }
	}
	return nil
}
