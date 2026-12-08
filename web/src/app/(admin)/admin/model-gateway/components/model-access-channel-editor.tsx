"use client";

import { useEffect, useState } from "react";
import { Alert, App, Form, Input, InputNumber, Modal, Select, Switch, Typography } from "antd";
import { nanoid } from "nanoid";
import { modelChannelProtocolOptions } from "@/lib/model-channel";
import type { AccessChannel } from "@/services/api/model-access";
import { channelKeyCounts, connectionIdentity, parseChannelKeyLines, validateChannelKeyPool, validateServiceAddress } from "../model-access-utils";

export function ModelAccessChannelEditor({ channel, busy, onCancel, onSave }: { channel: AccessChannel | null; busy: boolean; onCancel: () => void; onSave: (channel: AccessChannel) => Promise<void> }) {
    const [form] = Form.useForm<AccessChannel & { initialKeys?: string }>();
    const { modal } = App.useApp();
    const [dirty, setDirty] = useState(false), [error, setError] = useState("");
    const protocol = Form.useWatch("protocol", form) || "openai", baseUrl = Form.useWatch("baseUrl", form) || "";
    const changedConnection = Boolean(channel?.hasApiKey && connectionIdentity(protocol, baseUrl) !== connectionIdentity(channel.protocol, channel.baseUrl));
    useEffect(() => { form.resetFields(); if (channel) form.setFieldsValue({ ...channel, apiKey: "", initialKeys: "" }); setDirty(false); setError(""); }, [channel, form]);
    useEffect(() => {
        if (!channel || !dirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
        window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
    }, [channel, dirty]);
    const close = () => {
        if (busy) return;
        if (dirty) modal.confirm({ title: "放弃未保存的渠道修改？", okText: "放弃修改", cancelText: "继续编辑", onOk: onCancel });
        else onCancel();
    };
    const save = async () => {
        try {
            const { initialKeys, ...values } = await form.validateFields();
            const replaceKeys = !channel?.id || changedConnection;
            const keys = replaceKeys ? parseChannelKeyLines(initialKeys || "").map((apiKey, index) => ({ id: `key_${nanoid(12)}`, name: `密钥 ${index + 1}`, apiKey, enabled: true })) : channel?.keys;
            if (replaceKeys) validateChannelKeyPool(keys || [], values.enabled);
            await onSave({ ...channel!, ...values, id: channel?.id || `channel_${nanoid(12)}`, name: values.name.trim(), group: values.group?.trim() || "", baseUrl: values.baseUrl.trim().replace(/\/+$/, ""), apiKey: "", keys, keyStrategy: values.keyStrategy || channel?.keyStrategy || "round-robin" });
        } catch (cause) { if (cause instanceof Error) setError(cause.message); }
    };
    const options = [...modelChannelProtocolOptions.filter((item) => !["runninghub", "comfyui", "new-api", "88api"].includes(item.value)), { value: "new-api", label: "New（文字 / 图片 / 视频 / 音频）" }, { value: "gateway", label: "已有视频中间件" }];
    return <Modal title={channel?.id ? "编辑渠道" : "新增渠道"} open={Boolean(channel)} onCancel={close} onOk={() => void save()} confirmLoading={busy} okText="保存渠道" okButtonProps={{ "aria-label": "保存渠道" }} cancelText="取消" width={620} forceRender styles={{ body: { maxHeight: "70dvh", overflowY: "auto", paddingTop: 16 } }}>
        {error ? <Typography.Paragraph type="danger" role="alert">{error}</Typography.Paragraph> : null}
        <Form name="access-channel" form={form} layout="vertical" disabled={busy} onValuesChange={() => { setDirty(true); setError(""); }}>
            <Typography.Paragraph type="secondary">同一渠道的多个密钥共用接口地址和模型，可轮询或随机使用。</Typography.Paragraph>
            <div className="grid gap-x-4 sm:grid-cols-2"><Form.Item name="name" label="渠道名称" rules={[{ required: true, whitespace: true, message: "请输入便于区分的名称" }, { max: 80 }]}><Input placeholder="例如：365Rose、New 主站" /></Form.Item><Form.Item name="group" label="分组（可选）" rules={[{ validator: (_, value?: string) => new TextEncoder().encode(value?.trim() || "").length > 64 ? Promise.reject(new Error("分组最多 64 字节（约 21 个汉字）")) : Promise.resolve() }]}><Input maxLength={64} placeholder="例如：主力渠道、备用渠道" /></Form.Item></div>
            <Form.Item name="protocol" label="接口协议" rules={[{ required: true }]}><Select options={options} /></Form.Item>
            <Form.Item name="baseUrl" label="接口地址" rules={[{ required: true, whitespace: true, message: "请输入接口地址" }, { validator: validateServiceAddress }, { validator: (_, value: string) => protocol === "gateway" && /\/v1\/?$/.test(value?.trim() || "") ? Promise.reject(new Error("视频中间件请填写根地址，不带末尾 /v1")) : Promise.resolve() }]} extra={protocol === "gateway" ? "填写视频中间件根地址，不含末尾 /v1。" : "填写接口基础地址，例如 https://api.365rose.com/v1；不要填写登录页面或完整生图路径。"}><Input placeholder={protocol === "gateway" ? "https://gateway.example.com" : "https://api.example.com/v1"} autoComplete="off" /></Form.Item>
            {!channel?.id || changedConnection ? <>
                {changedConnection ? <Alert className="!mb-4" type="warning" showIcon title="接口协议或站点已改变" description="请重新填写新接口的密钥。保存后将替换原密钥池；停用渠道时也可以暂不填写。" /> : null}
                <Form.Item name="initialKeys" label={changedConnection ? "新接口密钥" : "初始密钥"} extra="每行一个，最多 100 个；保存后可在“管理密钥”中命名、追加和停用。暂不填写时请停用渠道。"><Input.TextArea aria-label={changedConnection ? "新接口密钥" : "初始密钥"} autoComplete="off" spellCheck={false} autoSize={{ minRows: 3, maxRows: 6 }} placeholder="粘贴 API 密钥，每行一个" /></Form.Item>
                <Form.Item name="keyStrategy" label="密钥选择策略"><Select options={[{ value: "round-robin", label: "轮询 · 依次使用" }, { value: "random", label: "随机 · 随机选择" }]} /></Form.Item>
            </> : <Alert className="!mb-4" type="info" showIcon title={`密钥 ${channelKeyCounts(channel).active} / ${channelKeyCounts(channel).total} 启用`} description="密钥单独管理。修改此处设置会保留原密钥，可从渠道列表的“管理密钥”追加或替换。" />}
            <div className="grid grid-cols-2 gap-x-4">
                <Form.Item name="timeout" label="请求超时（秒）" rules={[{ required: true }]}><InputNumber min={1} max={6000} precision={0} className="!w-full" /></Form.Item>
                <Form.Item name="enabled" label="启用渠道" valuePropName="checked"><Switch /></Form.Item>
            </div>
            {protocol === "new-api" || protocol === "gateway" ? <Form.Item name="mediaBaseUrl" label="本地参考素材访问地址（可选）" rules={[{ validator: validateServiceAddress }]} extra="使用 R2 / S3 时留空。本地存储填写上游可访问的画布 HTTPS 地址。"><Input placeholder="https://canvas.example.com" /></Form.Item> : null}
            <Form.Item name="remark" label="备注"><Input.TextArea maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
        </Form>
    </Modal>;
}
