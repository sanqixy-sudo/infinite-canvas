"use client";

import { useEffect, useState } from "react";
import { Alert, App, Form, Input, InputNumber, Modal, Select, Switch, Typography } from "antd";
import type { GatewayModelDefinition, GatewayPriceTier } from "@/lib/model-gateway";

export const emptyGatewayModel = (): GatewayModelDefinition => ({
    id: "", name: "", group: "通用视频", revision: "",
    capabilities: { maxImages: 0, maxVideos: 0, maxAudios: 0, maxTotal: 0, resolutions: ["720p"], ratios: ["9:16"], minDuration: 4, maxDuration: 15, firstFrame: false, lastFrame: false, audioOnly: false, watermark: false, generateAudio: false },
    pricing: { unit: "token", currency: "CNY", per: 1000000, tokenMode: "total_tokens", withoutVideoCents: 0, withVideoCents: 0, reserveTokens: 500000, reserveInputTokens: 0, reserveOutputTokens: 500000, tiers: [{ resolution: "720p", withoutVideoCents: 0, withVideoCents: 0 }] },
});
const moneyKeys = ["withoutVideoCents", "withVideoCents", "withoutVideoInputCents", "withoutVideoOutputCents", "withVideoInputCents", "withVideoOutputCents"] as const;
const priceParts = (split: boolean) => split ? ["Input", "Output"] as const : [""] as const;

export function GatewayModelEditor({ model, existingIds, onCancel, onSave, managed = false, busy = false }: { model: GatewayModelDefinition | null; existingIds: string[]; onCancel: () => void; onSave: (model: GatewayModelDefinition) => void | Promise<void>; managed?: boolean; busy?: boolean }) {
    const [form] = Form.useForm<GatewayModelDefinition>();
    const { modal } = App.useApp();
    const [dirty, setDirty] = useState(false), [error, setError] = useState("");
    const unit = Form.useWatch(["pricing", "unit"], form) || "token";
    const tokenMode = Form.useWatch(["pricing", "tokenMode"], form) || "total_tokens";
    const resolutions: string[] = Form.useWatch(["capabilities", "resolutions"], form) || [];
    const maxVideos = Form.useWatch(["capabilities", "maxVideos"], form) || 0;
    const maxImages = Form.useWatch(["capabilities", "maxImages"], form) || 0;
    const maxAudios = Form.useWatch(["capabilities", "maxAudios"], form) || 0;
    const firstFrame = Form.useWatch(["capabilities", "firstFrame"], form);
    const split = unit === "token" && tokenMode === "input_output_tokens";
    const unitLabel = unit === "token" ? "百万 Token" : unit === "second" ? "秒" : "次";
    useEffect(() => {
        if (!model) return;
        form.resetFields();
        setDirty(false); setError("");
        const source = model.id ? model : emptyGatewayModel();
        form.setFieldsValue({ ...source, capabilities: { ...source.capabilities, generateAudio: source.capabilities.generateAudio ?? true }, pricing: { ...source.pricing, tiers: source.pricing.tiers.map((tier) => {
            const next = { ...tier };
            for (const key of moneyKeys) next[key] = (tier[key] ?? 0) / 100;
            return next;
        }) } });
    }, [form, model]);
    const changeResolutions = (values: string[]) => {
        const tiers = form.getFieldValue(["pricing", "tiers"]) as GatewayPriceTier[] || [];
        form.setFieldValue(["pricing", "tiers"], values.map((resolution) => tiers.find((tier) => tier.resolution === resolution) || { resolution, withoutVideoCents: 0, withVideoCents: 0 }));
    };
    const save = async () => {
        try {
            const values = await form.validateFields();
            const caps = values.capabilities;
            const pricing = values.pricing;
            const tiers = pricing.tiers.map((tier) => {
                const next: GatewayPriceTier = { resolution: tier.resolution, withoutVideoCents: 0, withVideoCents: 0 };
                for (const kind of ["withoutVideo", "withVideo"] as const) for (const part of priceParts(split)) {
                    const key = `${kind}${part}Cents` as typeof moneyKeys[number];
                    const source = maxVideos > 0 ? key : `withoutVideo${part}Cents` as typeof moneyKeys[number];
                    next[key] = Math.round((tier[source] ?? 0) * 100);
                }
                return next;
            });
            await onSave({ ...values, id: values.id.trim(), name: values.name.trim(), group: values.group?.trim(), revision: model?.revision || "", variants: [],
                capabilities: { ...caps, firstFrame: caps.maxImages > 0 && caps.firstFrame, lastFrame: caps.maxImages > 1 && caps.firstFrame && caps.lastFrame, audioOnly: caps.maxAudios > 0 && caps.audioOnly },
                pricing: { ...pricing, currency: "CNY", per: unit === "token" ? 1000000 : 1, tokenMode: unit === "token" ? tokenMode : "", quantitySource: unit === "second" ? pricing.quantitySource === "response_duration" ? "response_duration" : "request_duration" : unit === "call" ? "successful_task" : undefined,
                    reserveTokens: unit === "token" && !split ? pricing.reserveTokens : 0,
                    reserveInputTokens: split ? pricing.reserveInputTokens || 0 : 0, reserveOutputTokens: split ? pricing.reserveOutputTokens || 0 : 0,
                    withoutVideoCents: tiers[0]?.withoutVideoCents || 0, withVideoCents: tiers[0]?.withVideoCents || 0, tiers },
            });
        } catch (cause) { if (cause instanceof Error) setError(cause.message); }
    };
    const close = () => { if (busy) return; if (dirty) modal.confirm({ title: "放弃未保存的视频规则？", okText: "放弃修改", cancelText: "继续编辑", onOk: onCancel }); else onCancel(); };
    return <Modal title={managed ? "视频能力与原价" : model?.id ? "编辑通用视频模型" : "添加通用视频模型"} open={model !== null} onCancel={close} onOk={() => void save()} confirmLoading={busy} okText={managed ? "保存视频规则" : "应用到待发布配置"} cancelText="取消" width={760} styles={{ body: { maxHeight: "70dvh", overflowY: "auto", paddingRight: 8 } }}>
        {error ? <Alert type="error" showIcon title={error} className="!my-3" /> : null}
        <Form name="access-video-rules" form={form} layout="vertical" className="!pt-3" disabled={busy} onValuesChange={() => { setDirty(true); setError(""); }}>
            <Alert type="info" showIcon title="按渠道实际支持的能力与价格填写" description={managed ? "上游型号已在模型设置中绑定。保存规则后模型转为未发布，请核对售价后发布；已有任务保持原规则。" : "模型 ID 必须与 New 中可调用的名称一致；名称和分组用于画布展示。这里只配置规则，不发起生成或扣费。应用后在页面保存并发布。"} className="!mb-5" />
            <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name="id" label="New 模型 ID" hidden={managed} rules={[{ required: true, whitespace: true, message: "请输入 New 中可调用的模型 ID" }, { max: 128 }, { validator: (_, value: string) => existingIds.includes(value?.trim()) && value?.trim() !== model?.id ? Promise.reject(new Error("该模型 ID 已存在")) : Promise.resolve() }]}><Input disabled={Boolean(model?.id)} placeholder="例如 doubao-seedance-2-0-fast-260128" /></Form.Item>
                <Form.Item name="name" label="展示名称" hidden={managed} rules={[{ required: true, whitespace: true, message: "请输入展示名称" }, { max: 100 }]}><Input placeholder="例如 Seedance 2.0 Fast" /></Form.Item>
                <Form.Item name="group" label="模型分组"><Input maxLength={80} placeholder="例如 特殊渠道、稳定官方、特价" /></Form.Item>
            </div>
            <Typography.Title level={5}>输入素材与画面</Typography.Title>
            <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-4">
                {([["maxImages", "图片上限"], ["maxVideos", "视频上限"], ["maxAudios", "音频上限"], ["maxTotal", "素材总上限"]] as const).map(([key, label]) => <Form.Item key={key} name={["capabilities", key]} label={label} rules={[{ required: true, message: "请输入数量" }]} extra={key === "maxTotal" ? "0 表示只限制各类型" : "0 表示不支持"}><InputNumber className="!w-full" min={0} max={key === "maxTotal" ? 3000 : 1000} precision={0} /></Form.Item>)}
            </div>
            <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name={["capabilities", "resolutions"]} label="支持的分辨率" extra="按实际支持填写，例如 720p、1080p；固定 720×1280 填 720p 和 9:16。" rules={[{ required: true, type: "array", min: 1, message: "至少选择一档分辨率" }, { validator: (_, values: string[]) => values?.every((value) => /^[1-9]\d{1,4}p$/.test(value)) ? Promise.resolve() : Promise.reject(new Error("分辨率须为 2～5 位正整数加 p，例如 720p、1080p")) }]}><Select mode="tags" options={["480p", "720p", "1080p", "1440p", "2160p"].map((value) => ({ value }))} onChange={changeResolutions} /></Form.Item>
                <Form.Item name={["capabilities", "ratios"]} label="支持的画面比例" rules={[{ required: true, type: "array", min: 1, message: "至少选择一个比例" }, { validator: (_, values: string[]) => values?.every((value) => value === "adaptive" || /^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(value)) ? Promise.resolve() : Promise.reject(new Error("比例两侧须为 1～9999 的整数，或填写 adaptive")) }]}><Select mode="tags" options={["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"].map((value) => ({ value, label: value === "adaptive" ? "自适应" : value }))} /></Form.Item>
                <Form.Item name={["capabilities", "minDuration"]} label="最短时长（秒）" rules={[{ required: true, message: "请输入最短时长" }]}><InputNumber min={1} max={86400} precision={0} className="!w-full" /></Form.Item>
                <Form.Item name={["capabilities", "maxDuration"]} label="最长时长（秒）" dependencies={[["capabilities", "minDuration"]]} rules={[{ required: true, message: "请输入最长时长" }, { validator: (_, value: number) => value >= form.getFieldValue(["capabilities", "minDuration"]) ? Promise.resolve() : Promise.reject(new Error("最长时长不能小于最短时长")) }]}><InputNumber min={1} max={86400} precision={0} className="!w-full" /></Form.Item>
            </div>
            <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">{([["firstFrame", "支持首帧"], ["lastFrame", "支持尾帧"], ["audioOnly", "允许仅音频参考"], ["generateAudio", "支持生成声音"], ["watermark", "支持水印选项"]] as const).map(([key, label]) => <Form.Item key={key} name={["capabilities", key]} label={label} valuePropName="checked"><Switch disabled={key === "firstFrame" ? maxImages < 1 : key === "lastFrame" ? maxImages < 2 || !firstFrame : key === "audioOnly" ? maxAudios < 1 : false} /></Form.Item>)}</div>
            <Typography.Title level={5}>原价与预扣</Typography.Title>
            <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name={["pricing", "unit"]} label="计费单位"><Select options={[{ value: "token", label: "按 Token" }, { value: "second", label: "按秒" }, { value: "call", label: "按次" }]} onChange={(value) => {
                    if (value === "second" && !["request_duration", "response_duration"].includes(form.getFieldValue(["pricing", "quantitySource"]))) form.setFieldValue(["pricing", "quantitySource"], "request_duration");
                    if (value === "token" && !["total_tokens", "input_output_tokens"].includes(form.getFieldValue(["pricing", "tokenMode"]))) form.setFieldValue(["pricing", "tokenMode"], "total_tokens");
                }} /></Form.Item>
                {unit === "token" ? <Form.Item name={["pricing", "tokenMode"]} label="Token 计价方式" rules={[{ required: true, message: "请选择 Token 计价方式" }]}><Select options={[{ value: "total_tokens", label: "总 Token 同价" }, { value: "input_output_tokens", label: "输入／输出分项" }]} /></Form.Item> : unit === "second" ? <Form.Item name={["pricing", "quantitySource"]} label="结算时长" initialValue="request_duration" rules={[{ type: "enum", enum: ["request_duration", "response_duration"], required: true, message: "请选择请求时长或响应实际时长" }]}><Select options={[{ value: "request_duration", label: "按请求时长" }, { value: "response_duration", label: "按响应实际时长" }]} /></Form.Item> : null}
                {unit === "token" ? (split ? ["reserveInputTokens", "reserveOutputTokens"] as const : ["reserveTokens"] as const).map((key) => <Form.Item key={key} name={["pricing", key]} label={key === "reserveTokens" ? "预扣总 Token" : key === "reserveInputTokens" ? "预扣输入 Token" : "预扣输出 Token"} dependencies={key === "reserveOutputTokens" ? [["pricing", "reserveInputTokens"]] : undefined} rules={[{ required: true, message: "请输入预扣量" }, { validator: (_, value: number) => {
                    const total = key === "reserveOutputTokens" ? value + (form.getFieldValue(["pricing", "reserveInputTokens"]) || 0) : value;
                    return key === "reserveInputTokens" || Number.isSafeInteger(total) && total > 0 && total <= 1000000000 ? Promise.resolve() : Promise.reject(new Error("预扣合计须为 1～1000000000 Token"));
                } }]}><InputNumber className="!w-full" min={split ? 0 : 1} max={1000000000} precision={0} /></Form.Item>) : null}
            </div>
            <Typography.Paragraph type="secondary">金额单位为人民币，最小 0.01 元 / {unitLabel}。用户售价仍在页面按倍率或固定算力设置。无视频参考包括纯文字、图片或音频参考。</Typography.Paragraph>
            {resolutions.map((resolution, index) => <div key={resolution} className="mb-4 rounded-lg border border-border p-3">
                <Typography.Text strong>{resolution}</Typography.Text>
                <Form.Item name={["pricing", "tiers", index, "resolution"]} hidden><Input /></Form.Item>
                <div className="mt-3 grid gap-x-4 sm:grid-cols-2">{(maxVideos > 0 ? ["withoutVideo", "withVideo"] as const : ["withoutVideo"] as const).flatMap((kind) => priceParts(split).map((part) => <Form.Item key={`${kind}${part}`} name={["pricing", "tiers", index, `${kind}${part}Cents`]} label={`${kind === "withoutVideo" ? "无视频参考" : "带视频参考"}${part === "Input" ? " · 输入" : part === "Output" ? " · 输出" : ""}`} extra={`元 / ${unitLabel}`} rules={[{ required: true, type: "number", min: 0.01, message: "请输入大于 0 的原价" }]}><InputNumber className="!w-full" min={0.01} precision={2} /></Form.Item>))}</div>
            </div>)}
            {unit === "token" ? <Typography.Paragraph type="secondary">任务先预扣，结束后按响应实际 Token 多退少补。分项模式必须返回输入与输出用量；缺少用量时保留结果并等待结算。</Typography.Paragraph> : null}
        </Form>
    </Modal>;
}
