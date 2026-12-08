package model

// ProductionProject owns a short-drama plan independently of its canvas JSON.
type ProductionProject struct {
	ID          string `json:"id" gorm:"primaryKey;size:128"`
	UserID      string `json:"-" gorm:"not null;size:128;uniqueIndex:idx_production_user_workspace,priority:1"`
	WorkspaceID string `json:"workspaceId" gorm:"not null;size:128;uniqueIndex:idx_production_user_workspace,priority:2"`
	Title       string `json:"title" gorm:"size:180"`
	Synopsis    string `json:"synopsis"`
	StyleGuide  string `json:"styleGuide"`
	Story       *ProductionStory `json:"story,omitempty" gorm:"serializer:json"`
	Revision    int64  `json:"revision" gorm:"not null"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

type ProductionNodeRef struct {
	CanvasID string `json:"canvasId"`
	NodeID   string `json:"nodeId"`
}

type ProductionEpisode struct {
	ProjectID string `json:"-" gorm:"primaryKey;size:128"`
	ID        string `json:"id" gorm:"primaryKey;size:128"`
	Title     string `json:"title" gorm:"size:180"`
	Script    string `json:"script"`
	SourceChapterIDs []string `json:"sourceChapterIds,omitempty" gorm:"serializer:json"`
	Elements []ProductionScriptElement `json:"elements,omitempty" gorm:"serializer:json"`
	Order     int    `json:"order"`
	Delivery *ProductionDeliveryEdit `json:"delivery,omitempty" gorm:"serializer:json"`
}

// Story writing belongs to the same revision as the production plan.
type ProductionStory struct {
	Outline string `json:"outline"`
	World string `json:"world"`
	Rules string `json:"rules,omitempty"`
	State string `json:"state,omitempty"`
	Chapters []ProductionChapter `json:"chapters"`
	Notes []ProductionStoryNote `json:"notes"`
	Relations []ProductionStoryRelation `json:"relations"`
}

type ProductionChapter struct {
	ID string `json:"id"`
	Volume string `json:"volume,omitempty"`
	Title string `json:"title"`
	Summary string `json:"summary"`
	Content string `json:"content"`
	Order int `json:"order"`
	Versions []ProductionChapterVersion `json:"versions"`
}

// Adapted from Reveric screenplay_element.dart; see third_party/reveric/README.md.
type ProductionScriptElement struct {
	ID string `json:"id"`
	Type string `json:"type"`
	Text string `json:"text"`
	SceneID string `json:"sceneId,omitempty"`
	CharacterID string `json:"characterId,omitempty"`
	Extension string `json:"extension,omitempty"`
}

type ProductionChapterVersion struct {
	ID string `json:"id"`
	Title string `json:"title"`
	Summary string `json:"summary"`
	Content string `json:"content"`
	CreatedAt string `json:"createdAt"`
}

type ProductionStoryNote struct {
	ID string `json:"id"`
	Kind string `json:"kind"`
	Title string `json:"title"`
	Content string `json:"content"`
	Status string `json:"status"`
}

type ProductionStoryRelation struct {
	ID string `json:"id"`
	FromID string `json:"fromId"`
	ToID string `json:"toId"`
	Label string `json:"label"`
}

type ProductionAudioTrack struct {
	Role string `json:"role,omitempty"`
	ID string `json:"id"`
	ShotID string `json:"shotId"`
	StorageKey string `json:"storageKey"`
	Label string `json:"label"`
	StartSeconds float64 `json:"startSeconds"`
	TrimStartSeconds float64 `json:"trimStartSeconds"`
	DurationSeconds float64 `json:"durationSeconds"`
	Gain float64 `json:"gain"`
}

type ProductionSubtitle struct {
	ID string `json:"id"`
	ShotID string `json:"shotId"`
	StartSeconds float64 `json:"startSeconds"`
	EndSeconds float64 `json:"endSeconds"`
	Text string `json:"text"`
}

type ProductionDeliveryEdit struct {
	LockedTracks []string `json:"lockedTracks,omitempty"`
	OriginalGain float64 `json:"originalGain"`
	BurnSubtitles bool `json:"burnSubtitles"`
	AudioTracks []ProductionAudioTrack `json:"audioTracks"`
	Subtitles []ProductionSubtitle `json:"subtitles"`
}

type ProductionScene struct {
	ProjectID   string `json:"-" gorm:"primaryKey;size:128"`
	ID          string `json:"id" gorm:"primaryKey;size:128"`
	EpisodeID   string `json:"episodeId" gorm:"size:128"`
	Title       string `json:"title" gorm:"size:180"`
	Description string `json:"description"`
	Order       int    `json:"order"`
}

type ProductionAsset struct {
	ProjectID   string              `json:"-" gorm:"primaryKey;size:128"`
	ID          string              `json:"id" gorm:"primaryKey;size:128"`
	Kind        string              `json:"kind" gorm:"size:20"`
	Title       string              `json:"title" gorm:"size:180"`
	Description string              `json:"description"`
	VariantOf   string              `json:"variantOf" gorm:"size:128"`
	References  []ProductionNodeRef `json:"references" gorm:"column:node_references;serializer:json"`
}

type ProductionCandidate struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	Kind       string `json:"kind"`
	CanvasID   string `json:"canvasId"`
	NodeID     string `json:"nodeId"`
	StorageKey string `json:"storageKey"`
	Content    string `json:"content"`
}

type ProductionShot struct {
	ProjectID   string   `json:"-" gorm:"primaryKey;size:128"`
	ID          string   `json:"id" gorm:"primaryKey;size:128"`
	EpisodeID   string   `json:"episodeId" gorm:"size:128"`
	SceneID     string   `json:"sceneId" gorm:"size:128"`
	Order       int      `json:"order"`
	Title       string   `json:"title" gorm:"size:180"`
	Description string   `json:"description"`
	Dialogue    string   `json:"dialogue"`
	Camera      string   `json:"camera"`
	Seconds     int      `json:"seconds"`
	SourceStartSeconds float64 `json:"sourceStartSeconds,omitempty"`
	AssetIDs    []string `json:"assetIds" gorm:"serializer:json"`
	CanvasID    string   `json:"canvasId" gorm:"size:128;index"`
	TextNodeID  string   `json:"textNodeId" gorm:"size:128"`
	ImageNodeID string   `json:"imageNodeId" gorm:"size:128"`
	VideoNodeID string   `json:"videoNodeId" gorm:"size:128"`
	Status      string   `json:"status" gorm:"size:20"`
	Candidates               []ProductionCandidate `json:"candidates" gorm:"serializer:json"`
	SelectedImageCandidateID string                `json:"selectedImageCandidateId" gorm:"size:128"`
	SelectedVideoCandidateID string                `json:"selectedVideoCandidateId" gorm:"size:128"`
}

type ProductionDocument struct {
	ProductionProject
	Episodes []ProductionEpisode `json:"episodes"`
	Scenes   []ProductionScene   `json:"scenes"`
	Assets   []ProductionAsset   `json:"assets"`
	Shots    []ProductionShot    `json:"shots"`
}
