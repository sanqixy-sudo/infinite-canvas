"use client";

import { useEffect, useState } from "react";
import { Alert, App, AutoComplete, Button, Form, Input, InputNumber, Modal, Select, Switch, Typography } from "antd";
import { nanoid } from "nanoid";
import { useUserStore } from "@/stores/use-user-store";
import { fetchChannelModels, type AdminModelChannel } from "@/services/api/admin";
import { fetchAccessChannelCatalog, modelKindLabels, type AccessChannel, type AccessModel, type ModelKind } from "@/services/api/model-access";
import type { GatewayModelDefinition } from "@/lib/model-gateway";
import { emptyPolicy, modelMode } from "../model-access-utils";

export function ModelAccessEditor({ model, channels, busy, onCancel, onSave }: { model: AccessModel | null; channels: AccessChannel[]; busy: boolean; onCancel: () => void; onSave: (model: AccessModel) => Promise<void> }) {
    const [form] = Form.useForm<AccessModel>();
    const { message, modal } = App.useApp();
    const token = useUserStore((state) => state.token);
    const vision = Form.useWatch(["capabilities", "vision"], form), published = Form.useWatch("enabled", form);
    const [dirty, setDirty] = useState(false), [error, setError] = useState(""), [catalog, setCatalog] = useState<GatewayModelDefinition[]>([]);
    const kind: ModelKind = Form.useWatch("kind", form) || "text", channelId = Form.useWatch("channelId", form), apiMode = Form.useWatch("apiMode", form), sendQuality = Form.useWatch(["requestOptions", "sendQuality"], form), imageEdit = Form.useWatch(["capabilities", "imageEdit"], form);
    const [knownModels, setKnownModels] = useState<string[]>([]), [discovering, setDiscovering] = useState(false);
    useEffect(() => { if (model) { form.resetFields(); form.setFieldsValue(model); setKnownModels([]); setCatalog([]); setDirty(false); setError(""); } }, [model, form]);
    const eligible = channels.filter((channel) => !["runninghub", "comfyui"].includes(channel.protocol) && (kind === "video" ? ["new-api", "gateway"].includes(channel.protocol) : channel.protocol !== "gateway"));
    const channel = channels.find((item) => item.id === channelId);
    const discover = async () => {
        if (!channel) return;
        const requestChannel = channel.id, requestToken = token;
        setDiscovering(true);
        try {
            const definitions = channel.protocol === "gateway" ? await fetchAccessChannelCatalog(token, channel.id) : undefined;
            const values = definitions ? definitions.map((item) => item.id) : await fetchChannelModels(token, { channel: channel as AdminModelChannel });
            if (definitions && requestToken === useUserStore.getState().token && form.getFieldValue("channelId") === requestChannel) setCatalog(definitions);
            if (requestToken === useUserStore.getState().token && form.getFieldValue("channelId") === requestChannel) { setKnownModels(values); message.success(`读取到 ${values.length} 个型号，请选择实际支持当前用途的型号`); }
        } catch (error) { if (requestToken === useUserStore.getState().token) message.error(error instanceof Error ? error.message : "型号读取失败，可以手动填写"); }
        finally { setDiscovering(false); }
    };
    const close = () => {
        if (busy) return;
        if (dirty) modal.confirm({ title: "放弃未保存的模型修改？", okText: "放弃修改", cancelText: "继续编辑", onOk: onCancel });
        else onCancel();
    };
    const save = async () => {
        try {
            const values = await form.validateFields();
            const id = model?.id || `model_${nanoid(12)}`;
            const rebound = Boolean(model?.id && (model.channelId !== values.channelId || model.upstreamModel !== values.upstreamModel.trim()));
            let video = kind === "video" && !rebound ? model?.video : undefined;
            if (kind === "video" && channel?.protocol === "gateway") {
                const definition = catalog.find((item) => item.id === values.upstreamModel.trim());
                if (definition) video = { definition, policy: video?.policy || emptyPolicy(id) };
                else if (!video || model?.channelId !== values.channelId || model?.upstreamModel !== values.upstreamModel.trim()) throw new Error("请先读取中间件型号，再选择包含能力与价格的模型");
            }
            await onSave({ ...model!, ...values, id, name: values.name.trim(), upstreamModel: values.upstreamModel.trim(), enabled: rebound ? false : values.enabled, requestOptions: values.requestOptions || {}, capabilities: values.capabilities || {}, video });
        } catch (cause) { if (cause instanceof Error) setError(cause.message); }
    };
    const modes = channel?.protocol === "gemini" ? [{ value: modelMode[kind], label: "Gemini 原生接口" }] : kind === "text" ? [{ value: "chat", label: "Chat Completions" }, { value: "responses", label: "Responses" }] : kind === "image" ? [{ value: "images", label: "Images 生图接口" }, { value: "chat", label: "Chat 图片接口" }, { value: "responses", label: "Responses 生图工具" }] : [{ value: modelMode[kind], label: kind === "video" ? "通用视频任务" : "Speech 语音合成" }];
    return <Modal title={model?.id ? "编辑模型" : "添加模型"} open={Boolean(model)} onCancel={close} onOk={() => void save()} confirmLoading={busy} okText="保存模型" cancelText="取消" width={700} destroyOnHidden styles={{ body: { maxHeight: "72dvh", overflowY: "auto", paddingTop: 16 } }}>
        {error ? <Alert type="error" showIcon title={error} className="!mb-4" /> : null}
        <Form name="access-model" form={form} layout="vertical" disabled={busy} onValuesChange={() => { setDirty(true); setError(""); }}>
            <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name="name" label="展示名称" rules={[{ required: true, whitespace: true, message: "请输入展示名称" }, { max: 100 }]}><Input placeholder="例如：Grok 生图 · 365Rose" /></Form.Item>
                <Form.Item name="kind" label="模型用途" rules={[{ required: true }]}><Select disabled={Boolean(model?.id)} options={Object.entries(modelKindLabels).map(([value, label]) => ({ value, label }))} onChange={(value: ModelKind) => { form.setFieldsValue({ apiMode: modelMode[value], channelId: "", enabled: false }); form.setFieldValue("requestOptions", value === "image" ? { responseFormat: "url", sendQuality: false, stream: false } : { stream: false }); form.setFieldValue("capabilities", {}); setKnownModels([]); setCatalog([]); }} /></Form.Item>
            </div>
            <Form.Item name="channelId" label="使用渠道" rules={[{ required: true, message: "请选择渠道" }, { validator: (_, value) => eligible.some((item) => item.id === value) ? Promise.resolve() : Promise.reject(new Error("所选渠道不支持此类模型，请重新选择")) }]} extra={kind === "video" ? "选择 New 或已有视频中间件，能力和价格在保存后继续配置。" : undefined}><Select options={eligible.map((item) => ({ value: item.id, label: `${item.name}${item.enabled ? "" : "（已停用）"}` }))} placeholder="选择已添加的渠道" onChange={(id) => { setKnownModels([]); setCatalog([]); if (channels.find((item) => item.id === id)?.protocol === "gemini") form.setFieldValue("apiMode", modelMode[kind]); }} /></Form.Item>
            <div className="flex items-start gap-2">
                <Form.Item name="upstreamModel" label="上游模型 ID" className="min-w-0 flex-1" rules={[{ required: true, whitespace: true, message: "填写供应商要求的真实型号" }, { max: 200 }]} extra="原样发送给该渠道；同名型号可以在不同渠道独立发布。"><AutoComplete options={knownModels.map((value) => ({ value }))} filterOption={(input, option) => String(option?.value || "").toLowerCase().includes(input.toLowerCase())} placeholder="例如：grok-imagine-image-2.0" /></Form.Item>
                <Button className="mt-[30px]" loading={discovering} disabled={!channel || busy} onClick={() => void discover()}>读取型号</Button>
            </div>
            <Form.Item name="apiMode" label="请求方式" rules={[{ required: true }]}><Select options={modes} /></Form.Item>
            {kind !== "video" ? <Form.Item name="credits" label={kind === "image" ? "每张图片售价（算力）" : "每次调用售价（算力）"} rules={[{ required: true, type: "number", min: 0.01, message: "请输入大于 0 的售价" }]} extra="此价格独立属于当前渠道的模型。"><InputNumber min={0.01} max={1000000} precision={2} className="!w-full" /></Form.Item> : <Alert type="info" showIcon title={model?.video ? "视频按已配置的能力与价格执行" : "先保存模型，再设置视频能力与售价"} description="视频支持按次、按秒或 Token 计费，配置完整后才可发布。" className="!mb-5" />}
            {kind === "image" ? <>
                <div className="grid gap-x-4 sm:grid-cols-2">
                    <Form.Item name={["requestOptions", "responseFormat"]} label="图片返回格式"><Select options={[{ value: "url", label: "图片 URL" }, { value: "b64_json", label: "Base64" }]} /></Form.Item>
                    <Form.Item name={["requestOptions", "size"]} label="固定尺寸（可选）" rules={[{ pattern: /^[1-9]\d{1,4}x[1-9]\d{1,4}$/, message: "填写像素尺寸，例如 1024x1024" }]} extra="留空使用画布尺寸；填写后固定使用此尺寸。"><Input placeholder="例如：1024x1024" /></Form.Item>
                    <Form.Item name={["requestOptions", "sendQuality"]} label="发送 quality 参数" valuePropName="checked"><Switch /></Form.Item>
                    {sendQuality ? <Form.Item name={["requestOptions", "quality"]} label="固定 quality（可选）"><Input placeholder="留空使用画布选项" /></Form.Item> : null}
                    <Form.Item name={["capabilities", "imageEdit"]} label="支持参考图 / 图生图" valuePropName="checked"><Switch /></Form.Item>
                    {imageEdit ? <Form.Item name={["capabilities", "maxImages"]} label="参考图上限" rules={[{ required: true, type: "number", min: 1, max: 32, message: "参考图数量为 1～32" }]}><InputNumber min={1} max={32} precision={0} className="!w-full" /></Form.Item> : null}
                </div>
                <Typography.Paragraph type="secondary">365Rose 示例使用 Images、URL、1024x1024，关闭 quality 和流式；其他能力按供应商实际接口填写。</Typography.Paragraph>
            </> : null}
            {kind === "text" ? <div className="grid gap-x-4 sm:grid-cols-2">
                <Form.Item name={["requestOptions", "maxTokens"]} label="最大输出 Token（可选）"><InputNumber min={1} max={1000000} precision={0} className="!w-full" /></Form.Item>
                <Form.Item name={["capabilities", "vision"]} label="支持图片理解" valuePropName="checked"><Switch /></Form.Item>
                {vision ? <Form.Item name={["capabilities", "maxImages"]} label="图片输入上限" rules={[{ required: true, type: "number", min: 1, max: 32, message: "图片数量为 1～32" }]}><InputNumber min={1} max={32} precision={0} className="!w-full" /></Form.Item> : null}
                <Form.Item name={["capabilities", "tools"]} label="支持工具调用" valuePropName="checked"><Switch /></Form.Item>
                <Form.Item name={["capabilities", "structuredOutput"]} label="支持结构化输出" valuePropName="checked"><Switch /></Form.Item>
            </div> : null}
            {kind === "text" || kind === "image" && apiMode !== "images" ? <Form.Item name={["requestOptions", "stream"]} label="启用流式响应" valuePropName="checked"><Switch /></Form.Item> : null}
            <Form.Item name="enabled" label="发布给用户" valuePropName="checked" extra="更换渠道或上游型号后会转为未发布，请重新核对参数与售价。"><Switch disabled={!published && (!channel?.enabled || kind === "video" && !model?.video)} /></Form.Item>
        </Form>
    </Modal>;
}
