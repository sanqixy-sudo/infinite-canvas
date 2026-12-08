package service

import (
	"time"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
)

// Preserve prose indentation and line breaks while enforcing the same size and NUL limits.
func productionBodyText(value, label string, max int) error {
    if utf8.RuneCountInString(value)>max || strings.ContainsRune(value,0) {return productionError(label+"超过长度限制或含无效字符")}
    return nil
}

func normalizeProductionStory(doc *model.ProductionDocument, checkID func(*string, string) error) error {
	chapters, entities := map[string]bool{}, map[string]bool{}
	for _, asset := range doc.Assets { entities[asset.ID] = true }
	if story := doc.Story; story != nil {
		if story.Chapters == nil { story.Chapters = []model.ProductionChapter{} }
		if story.Notes == nil { story.Notes = []model.ProductionStoryNote{} }
		if story.Relations == nil { story.Relations = []model.ProductionStoryRelation{} }
		if len(story.Chapters) > 100 || len(story.Notes) > 200 || len(story.Relations) > 300 { return productionError("故事最多 100 章、200 条设定与 300 条关系") }
		if err := productionText(&story.Outline, "故事大纲", 50000, false); err != nil { return err }
		if err := productionText(&story.World, "世界观", 20000, false); err != nil { return err }
		if err := productionText(&story.Rules, "写作规则", 20000, false); err != nil { return err }
		if err := productionText(&story.State, "故事状态", 20000, false); err != nil { return err }
		for i := range story.Chapters {
			chapter := &story.Chapters[i]
			if chapter.Versions == nil { chapter.Versions = []model.ProductionChapterVersion{} }
			if err := checkID(&chapter.ID, "小说章节"); err != nil { return err }
			if err := productionText(&chapter.Volume, "分卷名称", 180, false); err != nil { return err }
			if err := productionText(&chapter.Title, "章节标题", 180, true); err != nil { return err }
			if err := productionText(&chapter.Summary, "章节梗概", 4000, false); err != nil { return err }
			if err := productionBodyText(chapter.Content, "章节正文", 100000); err != nil { return err }
			if chapter.Order < 0 || chapter.Order > 100000 { return productionError("章节排序无效") }
			if len(chapter.Versions) > 5 { return productionError("每章最多保留 5 个历史版本") }
			for j := range chapter.Versions {
				version := &chapter.Versions[j]
				if err := checkID(&version.ID, "章节版本"); err != nil { return err }
				if err := productionText(&version.Title, "历史章节标题", 180, true); err != nil { return err }
				if err := productionText(&version.Summary, "历史章节梗概", 4000, false); err != nil { return err }
				if err := productionBodyText(version.Content, "历史章节正文", 100000); err != nil { return err }
				if _, err := time.Parse(time.RFC3339, version.CreatedAt); err != nil { return productionError("章节版本时间无效") }
			}
			chapters[chapter.ID] = true
		}
		for i := range story.Notes {
			note := &story.Notes[i]
			if err := checkID(&note.ID, "故事设定"); err != nil { return err }
			switch note.Kind { case "faction", "lore", "foreshadow": default: return productionError("故事设定类型无效") }
			if note.Status != "open" && note.Status != "resolved" { return productionError("故事设定状态无效") }
			if err := productionText(&note.Title, "设定标题", 180, true); err != nil { return err }
			if err := productionText(&note.Content, "设定内容", 20000, false); err != nil { return err }
			entities[note.ID] = true
		}
		for i := range story.Relations {
			relation := &story.Relations[i]
			if err := checkID(&relation.ID, "故事关系"); err != nil { return err }
			if !entities[relation.FromID] || !entities[relation.ToID] || relation.FromID == relation.ToID { return productionError("故事关系须连接两个已有的资产或设定") }
			if err := productionText(&relation.Label, "关系描述", 300, true); err != nil { return err }
		}
	}
	for _, episode := range doc.Episodes {
		seen := map[string]bool{}
		if len(episode.SourceChapterIDs) > 100 { return productionError("分集来源章节超过上限") }
		for _, id := range episode.SourceChapterIDs {
			if !chapters[id] || seen[id] { return productionError("分集来源章节不存在或重复") }
			seen[id] = true
		}
	}
	return nil
}
