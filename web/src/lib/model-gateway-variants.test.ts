import assert from "node:assert/strict";
import test from "node:test";
import { gatewayCountError, gatewayInputError, gatewayModel, gatewayParameters, gatewayResolution, gatewaySupportsAudio, gatewayVariants, resolveGatewayVariant, withFixedGatewayVideoSize, type PublishedGatewayModel } from "./model-gateway";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { gatewayQuoteMatches, requestCreditCost, type TokenQuote } from "@/constant/credits";

const caps = { resolutions: ["720p"], ratios: ["9:16"], minDuration: 4, maxDuration: 15, maxImages: 9, maxVideos: 1, maxAudios: 3, maxTotal: 0, firstFrame: false, lastFrame: false, audioOnly: false };
const pricing = { unit: "second" as const, quantitySource: "request_duration" as const, currency: "CNY" as const, per: 1, tokenMode: "" as const, reserveTokens: 0, reserveInputTokens: 0, reserveOutputTokens: 0, withoutVideoCents: 30, withVideoCents: 50, tiers: [{ resolution: "720p", withoutVideoCents: 30, withVideoCents: 50 }] };
const sale = { unit: "second" as const, tokenMode: "" as const, reserveTokens: 0, reserveInputTokens: 0, reserveOutputTokens: 0, withoutVideoCreditsPerMillion: 0, withVideoCreditsPerMillion: 0, tiers: [{ resolution: "720p", withoutVideoCreditsPerMillion: 0, withVideoCreditsPerMillion: 0, withoutVideoCredits: 3, withVideoCredits: 5 }] };
const model: PublishedGatewayModel = { id: "model", name: "标准模型", group: "特价", revision: "r1", displayName: "", badge: "", remark: "", capabilities: { ...caps, resolutions: ["720p", "1080p"], ratios: ["9:16", "16:9"], maxVideos: 3 }, pricing, sale: { ...sale, unit: "variants", variants: [{ id: "portrait", sale }, { id: "landscape", sale: { ...sale, tiers: sale.tiers.map((tier) => ({ ...tier, resolution: "1080p", withoutVideoCredits: 6 })) } }], tiers: [] }, variants: [{ id: "portrait", name: "竖屏", capabilities: caps, pricing }, { id: "landscape", name: "横屏", capabilities: { ...caps, resolutions: ["1080p"], ratios: ["16:9"], maxVideos: 3 }, pricing: { ...pricing, tiers: [{ resolution: "1080p", withoutVideoCents: 60, withVideoCents: 70 }] } }] };
const parameters = { resolution: "720p", ratio: "9:16", duration: 5, generateAudio: true, watermark: false };

test("规格联动不会组合出不支持的比例，连线按当前规格限制", () => {
    assert.equal(resolveGatewayVariant(model, parameters, [])?.id, "portrait");
    assert.throws(() => resolveGatewayVariant(model, { ...parameters, ratio: "16:9" }, []));
    assert.deepEqual(gatewayVariants(model, { resolution: "1080p" }).flatMap((v) => v.capabilities.ratios), ["16:9"]);
    const videos = [{ kind: "video" as const, role: "reference_video" as const }, { kind: "video" as const, role: "reference_video" as const }];
    assert.match(gatewayCountError(model, videos, parameters), /1 段视频/);
    assert.equal(gatewayInputError(model, videos, { ...parameters, resolution: "1080p", ratio: "16:9" }), "");
});

test("按秒规格预扣金额和报价同时匹配规格、单价及数量", () => {
    const options = { channelMode: "remote", model: "model", modelCosts: [{ model: "model", credits: 0, gateway: model }], seconds: 5, resolution: "720p", ratio: "9:16", referenceMode: "text" as const, hasReferenceVideo: false };
    assert.equal(requestCreditCost(options), 15);
    assert.equal(requestCreditCost({ ...options, hasReferenceVideo: true }), 25);
    assert.equal(requestCreditCost({ ...options, ratio: "16:9" }), null);
    const quote: TokenQuote = { unit: "second", variantId: "portrait", quantitySource: "request_duration", reserveUnits: 5, unitPriceCredits: 3, reserveCredits: 15, tokenMode: "", reserveTokens: 0, reserveInputTokens: 0, reserveOutputTokens: 0, unitPriceCreditsPerMillion: 3, inputPriceCreditsPerMillion: 0, outputPriceCreditsPerMillion: 0 };
    assert.equal(gatewayQuoteMatches(quote, model, parameters, "portrait", false), true);
    assert.equal(gatewayQuoteMatches({ ...quote, variantId: "landscape" }, model, parameters, "portrait", false), false);
    assert.equal(gatewayQuoteMatches({ ...quote, reserveUnits: 3, unitPriceCredits: 5 }, model, parameters, "portrait", false), false);
    assert.equal(gatewayQuoteMatches({ ...quote, quantitySource: "response_duration" }, model, parameters, "portrait", false), false);
});

test("参考场景和音频条件可单独决定规格", () => {
    const conditional = { ...model, variants: [{ ...model.variants![0], referenceModes: ["text" as const], generateAudio: false }, { ...model.variants![0], id: "video", referenceModes: ["video" as const], generateAudio: true }] };
    assert.throws(() => resolveGatewayVariant(conditional, parameters, []));
    assert.equal(resolveGatewayVariant(conditional, { ...parameters, generateAudio: false }, [])?.id, "portrait");
    assert.equal(resolveGatewayVariant(conditional, parameters, [{ kind: "video" }])?.id, "video");
});

test("秒和次报价接受折扣换算浮点误差，但不放过实际改价", () => {
    for (const unit of ["second", "call"] as const) {
        const source = unit === "call" ? "successful_task" as const : "request_duration" as const;
        const rate = 0.1 * 0.1;
        const definition: PublishedGatewayModel = { ...model, variants: [], pricing: { ...pricing, unit, quantitySource: source }, sale: { ...sale, unit, tiers: sale.tiers.map((tier) => ({ ...tier, withoutVideoCredits: rate, withVideoCredits: rate })) } };
        const units = unit === "call" ? 1 : parameters.duration;
        const quote: TokenQuote = { unit, quantitySource: source, reserveUnits: units, unitPriceCredits: 0.01, reserveCredits: units / 100, tokenMode: "", reserveTokens: 0, reserveInputTokens: 0, reserveOutputTokens: 0, unitPriceCreditsPerMillion: 0.01, inputPriceCreditsPerMillion: 0, outputPriceCreditsPerMillion: 0 };
        assert.equal(gatewayQuoteMatches(quote, definition, parameters, undefined, false), true);
        assert.equal(gatewayQuoteMatches({ ...quote, unitPriceCredits: 0.011 }, definition, parameters, undefined, false), false);
    }
});

function directConfig(capabilities: PublishedGatewayModel["capabilities"]): AiConfig {
    const definition = { ...model, id: "my-custom-video", variants: [], capabilities };
    return { ...defaultConfig, channelMode: "remote", model: definition.id, videoModel: definition.id, activeChannelId: "model-gateway", videoChannelId: "model-gateway", publicChannels: [{ id: "model-gateway", protocol: "gateway", enabled: true, models: [definition.id], gatewayModels: [definition] }], size: "1:1", vquality: "480", videoSeconds: "30", videoGenerateAudio: "true", videoWatermark: "true" };
}

test("混合New渠道按模型定义识别视频，不把文字模型当成视频", () => {
    const config = directConfig(caps);
    config.publicChannels[0].protocol = "new-api";
    config.publicChannels[0].models!.push("platform-text");
    assert.equal(gatewayModel(config)?.id, "my-custom-video");
    assert.equal(gatewayModel({ ...config, model: "platform-text", textModel: "platform-text" }), undefined);
});

test("自定义名称按配置识别声音与能力，切模型回到合法参数", () => {
    const config = directConfig({ ...caps, generateAudio: false, watermark: false });
    const normalized = withFixedGatewayVideoSize(config);
    assert.deepEqual(gatewayParameters(normalized), { resolution: "720p", ratio: "9:16", duration: 15, generateAudio: false, watermark: false });
    assert.equal(gatewaySupportsAudio(config), false);
    assert.equal(gatewaySupportsAudio(directConfig({ ...caps, generateAudio: true })), true);
    assert.match(gatewayInputError({ ...model, variants: [], capabilities: { ...caps, generateAudio: false } }, [], parameters), /不支持生成声音/);
    assert.equal(config.size, "1:1");
    assert.equal(config.videoSeconds, "30");
});

test("通用视频保留有效选择，分辨率规范化不产生重复后缀", () => {
    const config = { ...directConfig({ ...caps, ratios: ["16:9", "9:16"], resolutions: ["720p", "1080p"], generateAudio: true }), size: "16:9", vquality: "1080p", videoSeconds: "7", videoGenerateAudio: "false" };
    const normalized = withFixedGatewayVideoSize(config);
    assert.equal(normalized.size, "16:9");
    assert.equal(normalized.vquality, "1080");
    assert.equal(normalized.videoSeconds, "7");
    assert.equal(normalized.videoGenerateAudio, "false");
    assert.equal(gatewayResolution("720P"), "720p");
    assert.equal(gatewayResolution("1080"), "1080p");
    assert.equal(gatewayResolution("2k"), "2k");
});

test("通用模型像素尺寸只精确匹配已配置比例，不借用供应商的近似比例", () => {
    const config = directConfig({ ...caps, ratios: ["4:5", "5:4", "21:9"] });
    for (const [size, ratio] of [["720x900", "4:5"], ["900x720", "5:4"], ["2520x1080", "21:9"]]) {
        const parameters = gatewayParameters({ ...config, size });
        assert.equal(parameters.ratio, ratio);
    }
    assert.equal(gatewayParameters({ ...config, size: "1000x700" }).ratio, "1000x700");
    assert.match(gatewayInputError({ ...model, variants: [], capabilities: { ...caps, ratios: ["4:5"] } }, [], { ...parameters, ratio: "1000x700" }), /不支持所选画面比例/);
    assert.equal(gatewayParameters({ ...config, size: "0x900" }).ratio, "0x900");
    assert.equal(gatewayParameters({ ...config, size: "auto" }).ratio, "adaptive");
});

test("按次 Mini 301 与 Fast 933 按各类型限制素材，价格不乘视频秒数", () => {
    for (const [maxImages, maxVideos, maxAudios, minDuration] of [[3, 0, 1, 4], [9, 3, 3, 5]]) {
        const definition: PublishedGatewayModel = { ...model, id: "public-alias", variants: [], capabilities: { ...caps, maxImages, maxVideos, maxAudios, minDuration }, pricing: { ...pricing, unit: "call", quantitySource: "successful_task" }, sale: { unit: "call", tokenMode: "", reserveTokens: 0, reserveInputTokens: 0, reserveOutputTokens: 0, withoutVideoCreditsPerMillion: 0, withVideoCreditsPerMillion: 0, tiers: [{ resolution: "720p", withoutVideoCreditsPerMillion: 0, withVideoCreditsPerMillion: 0, withoutVideoCredits: 2, withVideoCredits: 2 }] } };
        const inputs = (["image", "video", "audio"] as const).flatMap((kind, i) => Array.from({ length: [maxImages, maxVideos, maxAudios][i] }, () => ({ kind, role: `reference_${kind}` as const })));
        assert.equal(gatewayInputError(definition, inputs, parameters), "");
        for (const kind of ["image", "video", "audio"] as const) assert.notEqual(gatewayCountError(definition, [...inputs, { kind }]), "");
        for (const seconds of [minDuration, 15]) assert.equal(requestCreditCost({ channelMode: "remote", model: definition.id, modelCosts: [{ model: definition.id, credits: 0, gateway: definition }], seconds, resolution: "720p", ratio: "9:16", hasReferenceVideo: maxVideos > 0 }), 2);
    }
});
