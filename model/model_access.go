package model

import gm "github.com/tigerowo/infinite-canvas/gateway/model"

type ModelAccessDefaults struct {
	Text  string `json:"text"`
	Image string `json:"image"`
	Video string `json:"video"`
	Audio string `json:"audio"`
}

type ModelRequestOptions struct {
	ResponseFormat string `json:"responseFormat,omitempty"`
	SendQuality    *bool  `json:"sendQuality,omitempty"`
	Quality        string `json:"quality,omitempty"`
	Size           string `json:"size,omitempty"`
	Stream         *bool  `json:"stream,omitempty"`
	MaxTokens      int    `json:"maxTokens,omitempty"`
}

type ModelAccessCapabilities struct {
	ImageEdit        bool `json:"imageEdit"`
	MaxImages        int  `json:"maxImages"`
	Vision           bool `json:"vision"`
	Tools            bool `json:"tools"`
	StructuredOutput bool `json:"structuredOutput"`
}

type ModelAccessVideo struct {
	Definition gm.ModelDefinition `json:"definition"`
	Policy     GatewayPolicy      `json:"policy"`
}

type PublishedModel struct {
	ID             string                  `json:"id"`
	Name           string                  `json:"name"`
	Kind           string                  `json:"kind"`
	ChannelID      string                  `json:"channelId"`
	UpstreamModel  string                  `json:"upstreamModel"`
	Enabled        bool                    `json:"enabled"`
	APIMode        string                  `json:"apiMode"`
	Credits        float64                 `json:"credits"`
	RequestOptions ModelRequestOptions     `json:"requestOptions"`
	Capabilities   ModelAccessCapabilities `json:"capabilities"`
	Video          *ModelAccessVideo       `json:"video,omitempty"`
}

// The private model section and channel credentials are updated atomically.
type ModelAccessSetting struct {
	Revision string              `json:"revision"`
	Enabled  bool                `json:"enabled"`
	Models   []PublishedModel    `json:"models"`
	Defaults ModelAccessDefaults `json:"defaults"`
}

type ModelAccessConfig struct {
	ModelAccessSetting
	Channels []ModelChannel `json:"channels"`
}

type ModelAccessProbeRequest struct {
	Revision  string `json:"revision"`
	ChannelID string `json:"channelId"`
	KeyID     string `json:"keyId,omitempty"`
}

type ModelAccessProbeResult struct {
	ChannelID   string `json:"channelId"`
	KeyID       string `json:"keyId"`
	CheckedAt   string `json:"checkedAt"`
	ElapsedMs   int64  `json:"elapsedMs"`
	Status      string `json:"status"`
	HTTPStatus  int    `json:"httpStatus,omitempty"`
	ModelCount  *int   `json:"modelCount,omitempty"`
	HasMore     bool   `json:"hasMore,omitempty"`
	RequestSent bool   `json:"requestSent"`
	Message     string `json:"message"`
}
