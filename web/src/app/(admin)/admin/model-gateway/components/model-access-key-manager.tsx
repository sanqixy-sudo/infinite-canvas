"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, App, Button, Checkbox, Empty, Input, Modal, Pagination, Popconfirm, Select, Space, Switch, Tag, Typography } from "antd";
import { Plus, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";
import type { AccessChannel, AccessChannelKey } from "@/services/api/model-access";
import { parseChannelKeyLines, validateChannelKeyPool } from "../model-access-utils";
import type { ChannelChecks } from "../use-channel-checks";
import { ChannelCheckProgress, ChannelCheckResult } from "./channel-check-result";

export function ModelAccessKeyManager({ channel, busy, checks, openedRevision, onCancel, onSave }: { channel: AccessChannel | null; busy: boolean; checks: ChannelChecks; openedRevision: string; onCancel: () => void; onSave: (channel: AccessChannel) => Promise<void> }) {
    const { modal } = App.useApp();
    const [keys, setKeys] = useState<AccessChannelKey[]>([]), [batch, setBatch] = useState("");
    const [strategy, setStrategy] = useState<"round-robin" | "random">("round-robin"), [enabled, setEnabled] = useState(true);
    const [dirty, setDirty] = useState(false), [error, setError] = useState("");
    const [search, setSearch] = useState(""), [status, setStatus] = useState<string>(), [selected, setSelected] = useState<string[]>([]), [page, setPage] = useState(1);
    const listTop = useRef<HTMLDivElement>(null);
    useEffect(() => {
        setKeys((channel?.keys || []).map((key) => ({ ...key, apiKey: "" })));
        setStrategy(channel?.keyStrategy || "round-robin"); setEnabled(channel?.enabled ?? true);
        setBatch(""); setDirty(false); setError(""); setSearch(""); setStatus(undefined); setSelected([]); setPage(1);
    }, [channel]);
    useEffect(() => {
        if (!channel || !dirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
        window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
    }, [channel, dirty]);
    const changed = () => { setDirty(true); setError(""); };
    const close = () => {
        if (busy) return;
        if (dirty) modal.confirm({ title: "放弃未保存的密钥修改？", okText: "放弃修改", cancelText: "继续编辑", onOk: onCancel });
        else onCancel();
    };
    const append = () => {
        try {
            const values = parseChannelKeyLines(batch, keys);
            if (!values.length) throw new Error("请先输入要追加的密钥，每行一个");
            setKeys([...keys, ...values.map((apiKey, index) => ({ id: `key_${nanoid(12)}`, name: `密钥 ${keys.length + index + 1}`, apiKey, enabled: true }))]);
            setBatch(""); setSearch(""); setStatus(undefined); setSelected([]); setPage(Math.floor(keys.length / 10) + 1); changed();
        } catch (cause) { if (cause instanceof Error) setError(cause.message); }
    };
    const updateKey = (id: string, patch: Partial<AccessChannelKey>) => { setKeys(keys.map((key) => key.id === id ? { ...key, ...patch } : key)); setSelected(selected.filter((value) => value !== id)); changed(); };
    const toggleSelected = (value: boolean) => { setKeys(keys.map((key) => selected.includes(key.id) ? { ...key, enabled: value } : key)); setSelected([]); changed(); };
    const legacy = Boolean(channel?.hasApiKey && !channel.keys?.length);
    const save = async () => {
        if (!channel) return;
        try {
            if (batch.trim()) throw new Error("还有未追加的密钥，请先点击“追加到密钥池”，或清空输入后保存");
            if (keys.length || !legacy) validateChannelKeyPool(keys, enabled);
            await onSave({ ...channel, enabled, keyStrategy: strategy, keys: keys.map((key) => ({ ...key, name: key.name.trim(), apiKey: key.apiKey?.trim() || "" })), apiKey: "" });
        } catch (cause) { if (cause instanceof Error) setError(cause.message); }
    };
    const active = keys.filter((key) => key.enabled && (key.hasApiKey || key.apiKey?.trim())).length;
    const filtered = keys.filter((key) => key.name.toLowerCase().includes(search.trim().toLowerCase()) && (!status || key.enabled === (status === "enabled")));
    const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 10)));
    const visible = filtered.slice((currentPage - 1) * 10, currentPage * 10);
    const stale = openedRevision !== checks.revision;
    const cannotCheck = busy || dirty || stale || checks.running;
    return <Modal title={`管理密钥 · ${channel?.name || ""}`} open={Boolean(channel)} width={760} destroyOnHidden confirmLoading={busy} okText="保存密钥" cancelText="取消" onCancel={close} onOk={() => void save()} styles={{ body: { maxHeight: "72dvh", overflowY: "auto", paddingTop: 16 } }}>
        <div className="space-y-5">
            {error ? <Alert className="sticky top-0 z-10" type="error" showIcon title={error} /> : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div><Typography.Text strong>{legacy && !keys.length ? "1 / 1" : `${active} / ${keys.length}`}</Typography.Text><Typography.Text type="secondary"> 个密钥启用</Typography.Text><div className="mt-1 text-xs text-muted-foreground">共享此渠道的接口地址和模型，保存后不回显密钥。</div></div>
                <Space><Typography.Text>启用渠道</Typography.Text><Switch aria-label="密钥管理中启用渠道" checked={enabled} disabled={busy} onChange={(value) => { setEnabled(value); changed(); }} /></Space>
            </div>
            {legacy ? <Alert type="info" showIcon title="此渠道当前使用单密钥" description="原密钥仍可使用。追加并保存密钥池后将替换原单密钥；如需继续使用原密钥，请一并重新填写。" /> : null}
            <div className="space-y-2"><Typography.Paragraph type="secondary" className="!mb-0 !text-xs">检测只读取已保存密钥的模型目录，不发起生成或自动停用密钥。通过不代表额度充足或具备生成权限。</Typography.Paragraph>{dirty || stale ? <Typography.Text type="warning">{stale ? "配置已变化，请取消并重新打开核对后检测或保存。" : "有未保存修改，请保存并重新打开后再检测。"}</Typography.Text> : null}<ChannelCheckProgress checks={checks} />{legacy ? <div className="space-y-2"><Button size="small" disabled={cannotCheck} onClick={() => { if (channel) void checks.start([{ channelId: channel.id, name: "单密钥" }]); }}>检测已保存单密钥</Button><ChannelCheckResult state={channel ? checks.get(channel.id) : undefined} /></div> : null}</div>
            <div className="flex flex-wrap items-center gap-3"><label htmlFor="channel-key-strategy">密钥选择策略</label><Select id="channel-key-strategy" aria-label="密钥选择策略" className="w-44" value={strategy} disabled={busy} onChange={(value) => { setStrategy(value); changed(); }} options={[{ value: "round-robin", label: "轮询 · 依次使用" }, { value: "random", label: "随机 · 随机选择" }]} /><Typography.Text type="secondary">只选择启用的密钥</Typography.Text></div>
            <div ref={listTop} className="space-y-3">
                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2"><Input.Search aria-label="搜索密钥名称" placeholder="搜索密钥名称" value={search} allowClear disabled={busy} onChange={(event) => { setSearch(event.target.value); setPage(1); setSelected([]); }} /><Select aria-label="筛选密钥状态" placeholder="全部状态" value={status} allowClear disabled={busy} onChange={(value) => { setStatus(value); setPage(1); setSelected([]); }} options={[{ value: "enabled", label: "已启用" }, { value: "disabled", label: "已停用" }]} /></div>
                <div className="flex flex-wrap items-center justify-between gap-2"><Checkbox aria-label="选择全部筛选密钥" disabled={busy || !filtered.length} checked={Boolean(filtered.length) && selected.length === filtered.length} indeterminate={selected.length > 0 && selected.length < filtered.length} onChange={(event) => setSelected(event.target.checked ? filtered.map((key) => key.id) : [])}>全选结果（{filtered.length}）</Checkbox><Typography.Text type="secondary">已选 {selected.length} 个 · 每页 10 个</Typography.Text></div>
                {selected.length ? <Space wrap><Button size="small" disabled={cannotCheck || keys.some((key) => selected.includes(key.id) && !key.hasApiKey)} onClick={() => { if (channel) void checks.start(keys.filter((key) => selected.includes(key.id)).map((key) => ({ channelId: channel.id, keyId: key.id, name: key.name }))); }}>检测所选密钥</Button><Button size="small" disabled={busy} onClick={() => toggleSelected(true)}>启用所选密钥</Button><Button size="small" disabled={busy} onClick={() => toggleSelected(false)}>停用所选密钥</Button><Button size="small" type="text" disabled={busy} onClick={() => setSelected([])}>取消密钥选择</Button><Typography.Text type="secondary">启停需保存后生效</Typography.Text></Space> : null}
            </div>
            <div className="space-y-3">
                {visible.length ? visible.map((key) => { const index = keys.findIndex((item) => item.id === key.id); return <div key={key.id} className="rounded-lg border border-border p-3">
                    <div className="mb-3 flex items-center justify-between gap-2"><Space size={6}><Checkbox aria-label={`选择密钥 ${index + 1}`} disabled={busy} checked={selected.includes(key.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, key.id] : selected.filter((id) => id !== key.id))}><Typography.Text type="secondary">{String(index + 1).padStart(2, "0")}</Typography.Text></Checkbox><Tag color={key.hasApiKey ? undefined : "processing"}>{key.hasApiKey ? "已保存" : "待保存"}</Tag></Space><Space><Switch size="small" aria-label={`启用密钥 ${index + 1}`} checked={key.enabled} disabled={busy} onChange={(value) => updateKey(key.id, { enabled: value })} /><Popconfirm title={`移除“${key.name || "此密钥"}”？`} description="保存密钥后生效，已提交的任务不受影响。" okText="移除" cancelText="取消" disabled={busy} onConfirm={() => { setKeys(keys.filter((item) => item.id !== key.id)); setSelected(selected.filter((id) => id !== key.id)); changed(); }}><Button type="text" danger size="small" aria-label={`移除密钥 ${index + 1}`} disabled={busy} icon={<Trash2 size={15} />} /></Popconfirm></Space></div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]"><Input aria-label={`密钥名称 ${index + 1}`} value={key.name} maxLength={120} disabled={busy} placeholder="为密钥命名，便于区分" onChange={(event) => updateKey(key.id, { name: event.target.value })} /><Input.Password aria-label={`密钥值 ${index + 1}`} autoComplete="new-password" value={key.apiKey || ""} disabled={busy} placeholder={key.hasApiKey ? "已保存，留空保留；输入则替换" : "输入 API 密钥"} onChange={(event) => updateKey(key.id, { apiKey: event.target.value })} /></div>
                    <div className="mt-3 flex flex-wrap items-start gap-3"><Button size="small" aria-label={`检测密钥 ${index + 1}`} disabled={cannotCheck || !key.hasApiKey} loading={Boolean(channel && checks.get(channel.id, key.id)?.phase === "running")} onClick={() => { if (channel) void checks.start([{ channelId: channel.id, keyId: key.id, name: key.name }]); }}>检测</Button><ChannelCheckResult state={channel ? checks.get(channel.id, key.id) : undefined} /></div>
                </div>; }) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={keys.length ? "没有符合条件的密钥" : legacy ? "尚未配置多密钥池" : "尚未添加密钥"} />}
            </div>
            <div aria-label="密钥分页" className="flex justify-end"><Pagination size="small" current={currentPage} pageSize={10} total={filtered.length} hideOnSinglePage showSizeChanger={false} disabled={busy} onChange={(value) => { setPage(value); listTop.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }} /></div>
            <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><Typography.Text strong>批量追加</Typography.Text><Typography.Text type="secondary">每行一个密钥 · 最多 100 个</Typography.Text></div>
                <Input.TextArea aria-label="批量追加密钥" value={batch} onChange={(event) => { setBatch(event.target.value); changed(); }} disabled={busy} autoComplete="off" spellCheck={false} autoSize={{ minRows: 3, maxRows: 6 }} placeholder={"粘贴多个 API 密钥，每行一个\n只追加新密钥，已有条目保留"} />
                <div className="flex flex-wrap gap-2"><Button icon={<Plus size={15} />} disabled={busy || !batch.trim()} onClick={append}>追加到密钥池</Button><Button type="text" disabled={busy || keys.length >= 100} onClick={() => { setKeys([...keys, { id: `key_${nanoid(12)}`, name: `密钥 ${keys.length + 1}`, apiKey: "", enabled: true }]); setSearch(""); setStatus(undefined); setSelected([]); setPage(Math.floor(keys.length / 10) + 1); changed(); }}>手动添加一个</Button></div>
            </div>
        </div>
    </Modal>;
}
