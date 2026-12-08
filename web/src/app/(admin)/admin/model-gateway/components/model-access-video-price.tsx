"use client";

import { useEffect, useState } from "react";
import { Alert, App, Form, InputNumber, Modal, Select, Typography } from "antd";
import type { AccessModel } from "@/services/api/model-access";
import type { GatewayPolicy } from "@/services/api/model-gateway";
import type { GatewayPriceTier, GatewaySaleTier } from "@/lib/model-gateway";

const priceKeys = ["withoutVideoCreditsPerMillion", "withVideoCreditsPerMillion", "withoutVideoInputCreditsPerMillion", "withoutVideoOutputCreditsPerMillion", "withVideoInputCreditsPerMillion", "withVideoOutputCreditsPerMillion", "withoutVideoCredits", "withVideoCredits"] as const;
function tiersFor(model: AccessModel, policy: GatewayPolicy): GatewaySaleTier[] {
    const definition = model.video!.definition;
    const specs = definition.variants?.length ? definition.variants : [{ ...definition, id: "" }];
    return specs.flatMap((spec) => spec.pricing.tiers.map((tier) => {
        const fixed = policy.tiers.find((item) => (item.variantId || "") === spec.id && item.resolution === tier.resolution);
        const result: GatewaySaleTier = { variantId: spec.id || undefined, resolution: tier.resolution, withoutVideoCreditsPerMillion: 0, withVideoCreditsPerMillion: 0 };
        for (const key of priceKeys) {
            const source = key.replace("CreditsPerMillion", "Cents").replace("Credits", "Cents") as Exclude<keyof GatewayPriceTier, "resolution">;
            result[key] = policy.mode === "fixed" ? fixed?.[key] ?? 0 : (tier[source] ?? 0) / 100 * policy.multiplier * policy.creditsPerYuan;
        }
        return result;
    }));
}
export function ModelAccessVideoPrice({ model, busy, onCancel, onSave }: { model: AccessModel | null; busy: boolean; onCancel: () => void; onSave: (model: AccessModel) => Promise<void> }) {
    const [policy, setPolicy] = useState<GatewayPolicy | null>(null), [error, setError] = useState("");
    const { modal } = App.useApp();
    useEffect(() => { setPolicy(model?.video?.policy || null); setError(""); }, [model]);
    if (!model?.video || !policy) return null;
    const definition = model.video.definition, specs = definition.variants?.length ? definition.variants : [{ ...definition, id: "" }], tiers = tiersFor(model, policy);
    const save = async () => {
        setError("");
        try { await onSave({ ...model, video: { ...model.video!, policy: { ...policy, tiers } } }); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败，修改已保留"); }
    };
    const close = () => {
        if (busy) return;
        if (JSON.stringify(policy) !== JSON.stringify(model.video!.policy)) modal.confirm({ title: "放弃未保存的售价修改？", okText: "放弃修改", cancelText: "继续编辑", onOk: onCancel });
        else onCancel();
    };
    return <Modal title={`${model.name} · 视频售价`} open onCancel={close} onOk={() => void save()} confirmLoading={busy} okText="保存售价" cancelText="取消" width={760} styles={{ body: { maxHeight: "72dvh", overflowY: "auto", paddingTop: 16 } }}>
        {error ? <Alert type="error" showIcon title={error} className="!mb-4" /> : null}
        <Form layout="vertical" disabled={busy}>
            <div className="grid gap-x-4 sm:grid-cols-3">
                <Form.Item label="售价方式"><Select aria-label="售价方式" value={policy.mode} options={[{ value: "multiplier", label: "原价 × 倍率" }, { value: "fixed", label: "固定算力单价" }]} onChange={(mode) => setPolicy({ ...policy, mode, tiers })} /></Form.Item>
                {policy.mode === "multiplier" ? <><Form.Item label="售价倍率"><InputNumber aria-label="售价倍率" className="!w-full" min={0.0001} max={10000} precision={4} value={policy.multiplier} onChange={(value) => setPolicy({ ...policy, multiplier: value ?? 0 })} /></Form.Item><Form.Item label="每元对应算力"><InputNumber aria-label="每元对应算力" className="!w-full" min={0.0001} max={1000000} precision={4} value={policy.creditsPerYuan} onChange={(value) => setPolicy({ ...policy, creditsPerYuan: value ?? 0 })} /></Form.Item></> : null}
            </div>
            {specs.map((spec) => {
                const unit = spec.pricing.unit === "token" ? "百万 Token" : spec.pricing.unit === "second" ? "秒" : "次", split = spec.pricing.unit === "token" && spec.pricing.tokenMode === "input_output_tokens";
                return <div key={spec.id} className="mb-5">
                    <Typography.Text strong>{spec.name}</Typography.Text>
                    {spec.pricing.tiers.map((tier) => {
                        const sale = tiers.find((item) => (item.variantId || "") === spec.id && item.resolution === tier.resolution)!;
                        return <div key={tier.resolution} className="mt-3 rounded-lg border border-border p-4"><Typography.Text strong>{tier.resolution}</Typography.Text><div className="mt-3 grid gap-x-4 sm:grid-cols-2">
                            {(["withoutVideo", "withVideo"] as const).flatMap((kind) => (split ? ["Input", "Output"] as const : [""] as const).map((part) => {
                                const key = (spec.pricing.unit === "token" ? `${kind}${part}CreditsPerMillion` : `${kind}Credits`) as typeof priceKeys[number];
                                const label = `${kind === "withoutVideo" ? "无视频参考" : "带视频参考"}${part === "Input" ? " · 输入" : part === "Output" ? " · 输出" : ""}`;
                                return <Form.Item key={key} label={label} extra={`算力 / ${unit}`}>
                                    {policy.mode === "fixed" ? <InputNumber aria-label={`${tier.resolution} ${label}售价`} className="!w-full" min={0.0001} max={1000000000} precision={4} value={sale[key]} onChange={(value) => setPolicy({ ...policy, tiers: tiers.map((item) => item === sale ? { ...item, [key]: value ?? 0 } : item) })} /> : <Typography.Text>{Number((sale[key] ?? 0).toFixed(4))}</Typography.Text>}
                                </Form.Item>;
                            }))}
                        </div></div>;
                    })}
                    <Typography.Paragraph type="secondary" className="!mt-3">{spec.pricing.unit === "token" ? "先按预扣量冻结算力，收到实际用量后结算；缺少用量时待核对。" : spec.pricing.unit === "call" ? "每个成功任务计一次。" : spec.pricing.quantitySource === "response_duration" ? "按请求时长预扣，按返回的实际时长结算。" : "按请求时长计费。"}</Typography.Paragraph>
                </div>;
            })}
        </Form>
    </Modal>;
}
