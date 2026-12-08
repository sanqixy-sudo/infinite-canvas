"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Checkbox, Empty, Form, Input, Popconfirm, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import { Plus, RefreshCw } from "lucide-react";
import { useUserStore } from "@/stores/use-user-store";
import { useConfigStore } from "@/stores/use-config-store";
import { fetchModelAccess, saveModelAccess, modelKindLabels, type AccessChannel, type AccessModel, type ModelAccessSettings, type ModelKind } from "@/services/api/model-access";
import { ModelAccessChannelEditor } from "./components/model-access-channel-editor";
import { ModelAccessKeyManager } from "./components/model-access-key-manager";
import { ModelAccessEditor } from "./components/model-access-editor";
import { ModelAccessVideoPrice } from "./components/model-access-video-price";
import { ModelAccessTest } from "./components/model-access-test";
import { emptyGatewayModel, GatewayModelEditor } from "./components/gateway-model-editor";
import { assertAccessRecordUnchanged, channelKeyCounts, emptyPolicy, modelMode, repairAccessDefaults } from "./model-access-utils";
import { modelChannelProtocolOptions } from "@/lib/model-channel";
import { useChannelChecks } from "./use-channel-checks";
import { firstChannelCheckTarget } from "./channel-check-utils";
import { ChannelCheckProgress, ChannelCheckResult } from "./components/channel-check-result";

const newChannel = (): AccessChannel => ({ id: "", name: "", protocol: "openai", baseUrl: "", apiKey: "", models: [], weight: 1, timeout: 600, enabled: true, remark: "", group: "", keys: [], keyStrategy: "round-robin" });
const newModel = (kind: ModelKind = "text", channelId = ""): AccessModel => ({ id: "", name: "", kind, channelId, upstreamModel: "", enabled: false, apiMode: modelMode[kind], credits: 1, requestOptions: kind === "image" ? { responseFormat: "url", sendQuality: false, stream: false } : { stream: false }, capabilities: {} });
const protocolLabel = (protocol: string) => protocol === "gateway" ? "视频中间件" : modelChannelProtocolOptions.find((item) => item.value === protocol)?.label || protocol;

export default function ModelAccessPage() {
    const token = useUserStore((state) => state.token), sessionVersion = useUserStore((state) => state.sessionVersion);
    const { message } = App.useApp(), queryClient = useQueryClient();
    const [tab, setTab] = useState("channels"), [kind, setKind] = useState<ModelKind | "all">("all"), [keyword, setKeyword] = useState("");
    const [channel, setChannel] = useState<AccessChannel | null>(null), [editing, setEditing] = useState<AccessModel | null>(null), [videoRules, setVideoRules] = useState<AccessModel | null>(null), [videoPrice, setVideoPrice] = useState<AccessModel | null>(null), [testing, setTesting] = useState<AccessModel | null>(null);
    const [keyChannel, setKeyChannel] = useState<AccessChannel | null>(null), [channelSearch, setChannelSearch] = useState(""), [channelProtocol, setChannelProtocol] = useState<string>(), [channelGroup, setChannelGroup] = useState<string>(), [channelStatus, setChannelStatus] = useState<string>(), [selectedChannels, setSelectedChannels] = useState<string[]>([]);
    const [channelRevision, setChannelRevision] = useState(""), [keyRevision, setKeyRevision] = useState("");
    const [busy, setBusy] = useState(false), [error, setError] = useState(""), saving = useRef(false);
    const [defaults, setDefaults] = useState<ModelAccessSettings["defaults"]>({ text: "", image: "", video: "", audio: "" }), [defaultsDirty, setDefaultsDirty] = useState(false);
    const originalDefaults = useRef<ModelAccessSettings["defaults"] | null>(null);
    const query = useQuery({ queryKey: ["model-access", token], queryFn: () => fetchModelAccess(token), enabled: Boolean(token), refetchOnWindowFocus: false });
    const data = query.data;
    const checks = useChannelChecks(data?.revision);
    const videoDefinition = useMemo(() => videoRules ? videoRules.video?.definition || { ...emptyGatewayModel(), id: videoRules.id, name: videoRules.name } : null, [videoRules]);
    useEffect(() => { setChannel(null); setKeyChannel(null); setSelectedChannels([]); setEditing(null); setVideoRules(null); setVideoPrice(null); setTesting(null); setError(""); setBusy(false); saving.current = false; setDefaultsDirty(false); originalDefaults.current = null; }, [token, sessionVersion]);
    useEffect(() => { if (data && !defaultsDirty) setDefaults(data.defaults); }, [data, defaultsDirty]);
    useEffect(() => { setSelectedChannels([]); }, [channelSearch, channelProtocol, channelGroup, channelStatus]);
    useEffect(() => { if (data) setSelectedChannels((ids) => ids.filter((id) => data.channels.some((item) => item.id === id))); }, [data]);
    useEffect(() => {
        if (!defaultsDirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
        window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
    }, [defaultsDirty]);
    const persist = async (next: ModelAccessSettings) => {
        if (saving.current) throw new Error("正在保存，请稍候");
        const requestToken = token, requestSession = sessionVersion;
        const current = () => useUserStore.getState().token === requestToken && useUserStore.getState().sessionVersion === requestSession;
        saving.current = true; setBusy(true); setError("");
        try {
            const saved = await saveModelAccess(token, repairAccessDefaults(next));
            if (!current()) throw new Error("登录状态已变化，请重新打开配置");
            queryClient.setQueryData(["model-access", token], saved);
            try { await useConfigStore.getState().loadPublicSettings(); } catch { if (current()) message.warning("配置已保存，模型列表刷新失败，请刷新页面"); }
            if (!current()) throw new Error("登录状态已变化");
            message.success({ content: "已保存", key: "model-access-save" });
            return saved;
        } catch (cause) {
            let failure = cause;
            if (current() && cause instanceof Error && cause.message.includes("模型配置已更新")) {
                try {
                    const latest = await fetchModelAccess(token);
                    if (current()) queryClient.setQueryData(["model-access", token], latest);
                    failure = new Error("其他页面已更新配置。已读取最新配置，当前编辑仍保留，请核对后再次保存。");
                } catch { /* Keep the draft and the original conflict error. */ }
            }
            if (current()) setError(failure instanceof Error ? failure.message : "保存失败，修改尚未生效");
            throw failure;
        } finally { if (current()) { saving.current = false; setBusy(false); } }
    };
    const run = (next: ModelAccessSettings) => { void persist(next).catch(() => undefined); };
    const saveDefaults = async () => {
        if (!data) return;
        try {
            assertAccessRecordUnchanged(originalDefaults.current, data.defaults);
            await persist({ ...data, defaults }); setDefaultsDirty(false); originalDefaults.current = null;
        } catch (cause) { if (useUserStore.getState().token === token && useUserStore.getState().sessionVersion === sessionVersion) setError(cause instanceof Error ? cause.message : "保存失败，默认模型修改仍保留"); }
    };
    const openChannel = (value: AccessChannel) => { setChannelRevision(data?.revision || ""); setChannel(value); };
    const openKeys = (value: AccessChannel) => { setKeyRevision(data?.revision || ""); setKeyChannel(value); };
    const saveChannel = async (value: AccessChannel, original: AccessChannel | null, openedRevision: string) => {
        if (!data) throw new Error("配置尚未加载");
        if (openedRevision !== data.revision) throw new Error("配置已变化，密钥可能已被其他管理员替换。当前草稿仍保留，请取消并重新打开核对后再保存。");
        if (original?.id) assertAccessRecordUnchanged(original, data.channels.find((item) => item.id === original.id));
        return persist({ ...data, channels: data.channels.some((item) => item.id === value.id) ? data.channels.map((item) => item.id === value.id ? value : item) : [...data.channels, value] });
    };
    const toggleChannels = (ids: string[], enabled: boolean) => {
        if (!data) return;
        if (enabled && data.channels.some((item) => ids.includes(item.id) && !channelKeyCounts(item).active)) { message.warning("所选渠道存在没有启用密钥的渠道，请先管理密钥"); return; }
        void persist({ ...data, channels: data.channels.map((item) => ids.includes(item.id) ? { ...item, enabled } : item) }).then(() => setSelectedChannels([])).catch(() => undefined);
    };
    const saveModel = async (model: AccessModel, original: AccessModel | null = null) => {
        if (!data) throw new Error("配置尚未加载");
        if (original?.id) assertAccessRecordUnchanged(original, data.models.find((item) => item.id === original.id));
        const saved = await persist({ ...data, models: data.models.some((item) => item.id === model.id) ? data.models.map((item) => item.id === model.id ? model : item) : [...data.models, model] });
        return saved.models.find((item) => item.id === model.id)!;
    };
    const channelName = (id: string) => data?.channels.find((item) => item.id === id)?.name || "渠道不存在";
    const usable = (model: AccessModel) => model.enabled && data?.channels.some((item) => item.id === model.channelId && item.enabled);
    const filtered = data?.models.filter((model) => (kind === "all" || model.kind === kind) && `${model.name} ${model.upstreamModel} ${channelName(model.channelId)}`.toLowerCase().includes(keyword.trim().toLowerCase())) || [];
    const filteredChannels = data?.channels.filter((item) => (!channelProtocol || item.protocol === channelProtocol) && (channelGroup === undefined || (item.group || "") === channelGroup) && (!channelStatus || item.enabled === (channelStatus === "enabled")) && `${item.name} ${item.baseUrl} ${item.group || ""}`.toLowerCase().includes(channelSearch.trim().toLowerCase())) || [];
    const checkChannel = (item: AccessChannel) => {
        const target = firstChannelCheckTarget(item);
        return <Button size="small" aria-label={`检测渠道 ${item.name}`} disabled={busy || checks.running || !target} title={target ? `仅检测“${target.name}”读取目录，不是全池检测` : "没有启用的已保存密钥；可进入管理密钥检测指定项"} onClick={() => { if (target) void checks.start([target]); }}>检测</Button>;
    };
    const channelResult = (item: AccessChannel) => {
        const target = firstChannelCheckTarget(item), state = target ? checks.get(item.id, target.keyId) : undefined;
        return state ? <div className="space-y-1"><Typography.Text type="secondary" className="!text-xs">仅密钥：{target!.name}</Typography.Text><ChannelCheckResult state={state} /></div> : <Typography.Text type="secondary" className="!text-xs">尚未检测</Typography.Text>;
    };
    const channelActions = (item: AccessChannel) => <Space wrap size={4}>{checkChannel(item)}<Button size="small" type="primary" ghost disabled={busy} onClick={() => openKeys(item)}>管理密钥</Button><Button size="small" disabled={busy} onClick={() => openChannel(item)}>编辑</Button><Button size="small" disabled={busy} onClick={() => { setTab("models"); setEditing(newModel(item.protocol === "gateway" ? "video" : "text", item.id)); }}>添加模型</Button><Popconfirm title={`删除渠道“${item.name}”？`} description="已有任务仍使用提交时的配置。" okText="删除" cancelText="取消" disabled={busy || data?.models.some((model) => model.channelId === item.id)} onConfirm={() => data && persist({ ...data, channels: data.channels.filter((current) => current.id !== item.id) })}><Button size="small" type="text" danger disabled={busy || data?.models.some((model) => model.channelId === item.id)} title="请先移除或重新绑定该渠道下的模型">删除</Button></Popconfirm></Space>;
    return <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><Typography.Title level={3} className="!mb-1">模型接入</Typography.Title><Typography.Paragraph type="secondary" className="!mb-0">多个渠道独立保存密钥，统一发布文字、图片、视频和音频模型。</Typography.Paragraph></div><Button icon={<RefreshCw size={15} />} disabled={busy} loading={query.isFetching} onClick={() => { setError(""); void query.refetch(); }}>刷新配置</Button></div>
        {query.error || error ? <Alert type="error" showIcon title={error || (query.error instanceof Error ? query.error.message : "配置读取失败")} description="保存失败时编辑内容会保留。若提示配置已被修改，请刷新配置后核对，再保存当前编辑。" /> : null}
        <Card loading={query.isLoading} className="max-sm:[&>.ant-card-body]:!p-3">
            {data ? <Tabs activeKey={tab} onChange={setTab} items={[
                { key: "channels", label: `渠道管理（${data.channels.length}）`, children: <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3"><div><Typography.Text strong>{data.channels.filter((item) => item.enabled).length} 个渠道启用</Typography.Text><Typography.Text type="secondary"> / {data.channels.length} 个渠道 · {data.channels.reduce((total, item) => total + channelKeyCounts(item).total, 0)} 个密钥</Typography.Text><div className="mt-1 text-xs text-muted-foreground">同一渠道可添加多个密钥，共用地址与模型。</div></div><Button type="primary" icon={<Plus size={15} />} disabled={busy} onClick={() => openChannel(newChannel())}>新增渠道</Button></div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1fr)_170px_150px_130px]">
                        <Input.Search aria-label="搜索渠道" placeholder="搜索名称、接口地址或分组" value={channelSearch} onChange={(event) => setChannelSearch(event.target.value)} allowClear />
                        <Select aria-label="筛选渠道协议" placeholder="全部协议" value={channelProtocol} onChange={setChannelProtocol} allowClear options={[...new Set(data.channels.map((item) => item.protocol))].map((value) => ({ value, label: protocolLabel(value) }))} />
                        <Select aria-label="筛选渠道分组" placeholder="全部分组" value={channelGroup} onChange={setChannelGroup} allowClear options={[...new Set(data.channels.map((item) => item.group || ""))].sort().map((value) => ({ value, label: value || "未分组" }))} />
                        <Select aria-label="筛选渠道状态" placeholder="全部状态" value={channelStatus} onChange={setChannelStatus} allowClear options={[{ value: "enabled", label: "已启用" }, { value: "disabled", label: "已停用" }]} />
                    </div>
                    <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
                        <Space wrap><Checkbox aria-label="选择全部筛选渠道" disabled={busy || !filteredChannels.length} checked={Boolean(filteredChannels.length) && selectedChannels.length === filteredChannels.length} indeterminate={selectedChannels.length > 0 && selectedChannels.length < filteredChannels.length} onChange={(event) => setSelectedChannels(event.target.checked ? filteredChannels.map((item) => item.id) : [])}>已选 {selectedChannels.length} 个</Checkbox>{selectedChannels.length ? <><Button size="small" disabled={busy} onClick={() => toggleChannels(selectedChannels, true)}>批量启用</Button><Popconfirm title={`停用所选 ${selectedChannels.length} 个渠道？`} description="这些渠道的默认模型选择将清空，已有任务不受影响。" okText="停用" cancelText="取消" disabled={busy} onConfirm={() => toggleChannels(selectedChannels, false)}><Button size="small" disabled={busy}>批量停用</Button></Popconfirm><Button size="small" type="text" disabled={busy} onClick={() => setSelectedChannels([])}>取消选择</Button></> : null}</Space>
                        <Typography.Text type="secondary">{filteredChannels.length} 个结果</Typography.Text>
                    </div>
                    <Typography.Paragraph type="secondary" className="!mb-0 !text-xs">渠道检测只读取第一个启用密钥的模型目录，不发起生成，不代表额度或生成权限可用。全池检测请进入“管理密钥”。</Typography.Paragraph>
                    <ChannelCheckProgress checks={checks} />
                    <Table<AccessChannel> className="max-md:hidden" rowKey="id" size="middle" dataSource={filteredChannels} pagination={{ pageSize: 12, hideOnSinglePage: true }} scroll={{ x: 1050 }} rowSelection={{ selectedRowKeys: selectedChannels, onChange: (ids) => setSelectedChannels(ids.map(String)), getCheckboxProps: (item) => ({ disabled: busy, "aria-label": `选择渠道 ${item.name}` }), columnWidth: 40 }} locale={{ emptyText: <Empty description={data.channels.length ? "没有符合条件的渠道" : "尚未添加渠道"}>{!data.channels.length ? <Button type="primary" onClick={() => openChannel(newChannel())}>添加第一个渠道</Button> : null}</Empty> }} columns={[
                        { title: "渠道", key: "name", render: (_, item) => <div><Typography.Text strong>{item.name}</Typography.Text><div className="max-w-[250px] truncate text-xs text-muted-foreground" title={item.baseUrl}>{item.baseUrl}</div>{item.group ? <Tag className="!mt-1">{item.group}</Tag> : null}<div className="mt-2 max-w-[280px]">{channelResult(item)}</div></div> },
                        { title: "协议", dataIndex: "protocol", width: 130, render: (value: string) => protocolLabel(value) },
                        { title: "模型", key: "models", width: 70, render: (_, item) => data.models.filter((model) => model.channelId === item.id).length },
                        { title: "密钥 · 启用 / 总数", key: "key", width: 155, render: (_, item) => <div><Button type="link" className="!h-auto !p-0" aria-label={`管理 ${item.name} 的密钥`} disabled={busy} onClick={() => openKeys(item)}>{channelKeyCounts(item).active} / {channelKeyCounts(item).total}</Button><div className="text-xs text-muted-foreground">{item.keys?.length ? item.keyStrategy === "random" ? "随机" : "轮询" : item.hasApiKey ? "单密钥" : "待添加"}</div></div> },
                        { title: "启用", key: "enabled", width: 80, render: (_, item) => <Switch aria-label={`启用渠道 ${item.name}`} checked={item.enabled} disabled={busy} onChange={(enabled) => toggleChannels([item.id], enabled)} /> },
                        { title: "操作", key: "actions", width: 280, render: (_, item) => channelActions(item) },
                    ]} />
                    <div className="space-y-3 md:hidden">{filteredChannels.length ? filteredChannels.map((item) => <div key={item.id} className="space-y-3 rounded-lg border border-border p-3">
                        <div className="flex items-center justify-between gap-2"><Checkbox aria-label={`选择渠道 ${item.name}`} checked={selectedChannels.includes(item.id)} disabled={busy} onChange={(event) => setSelectedChannels(event.target.checked ? [...selectedChannels, item.id] : selectedChannels.filter((id) => id !== item.id))}><Typography.Text strong className="break-words">{item.name}</Typography.Text></Checkbox><Switch aria-label={`启用渠道 ${item.name}`} checked={item.enabled} disabled={busy} onChange={(enabled) => toggleChannels([item.id], enabled)} /></div>
                        <div className="break-all text-xs text-muted-foreground">{item.baseUrl}</div><Space wrap size={4}><Tag>{protocolLabel(item.protocol)}</Tag>{item.group ? <Tag>{item.group}</Tag> : null}<Typography.Text type="secondary">{data.models.filter((model) => model.channelId === item.id).length} 个模型</Typography.Text></Space>
                        <div className="flex items-center justify-between gap-2"><Typography.Text>密钥 {channelKeyCounts(item).active} / {channelKeyCounts(item).total} 启用</Typography.Text><Typography.Text type="secondary">{item.keys?.length ? item.keyStrategy === "random" ? "随机选择" : "轮询使用" : item.hasApiKey ? "单密钥" : "待添加"}</Typography.Text></div>
                        {channelActions(item)}
                        {channelResult(item)}
                    </div>) : <Empty description={data.channels.length ? "没有符合条件的渠道" : "点击上方按钮添加第一个渠道"} />}</div>
                </div> },
                { key: "models", label: `模型与发布（${data.models.length}）`, children: <div className="space-y-4">
                    <div className="flex flex-wrap gap-3"><Select aria-label="筛选模型用途" className="w-32" value={kind} onChange={setKind} options={[{ value: "all", label: "全部用途" }, ...Object.entries(modelKindLabels).map(([value, label]) => ({ value, label }))]} /><Input.Search aria-label="搜索模型" className="min-w-[180px] flex-1" placeholder="搜索名称、上游型号或渠道" value={keyword} onChange={(event) => setKeyword(event.target.value)} allowClear /><Button type="primary" icon={<Plus size={15} />} disabled={busy || !data.channels.length} onClick={() => setEditing(newModel(kind === "all" ? "text" : kind))}>添加模型</Button></div>
                    <Table<AccessModel> className="max-md:hidden" rowKey="id" dataSource={filtered} pagination={{ pageSize: 12, hideOnSinglePage: true }} scroll={{ x: 920 }} locale={{ emptyText: <Empty description={!data.channels.length ? "先添加渠道，再发布模型" : "没有符合条件的模型"}>{!data.channels.length ? <Button onClick={() => setTab("channels")}>前往渠道管理</Button> : null}</Empty> }} columns={[
                        { title: "模型", key: "model", render: (_, item) => <div className="max-w-[280px]"><Typography.Text strong>{item.name}</Typography.Text><div className="break-all text-xs text-muted-foreground">{item.upstreamModel}</div></div> },
                        { title: "用途", dataIndex: "kind", width: 70, render: (value: ModelKind) => modelKindLabels[value] },
                        { title: "渠道", dataIndex: "channelId", width: 150, render: (value) => channelName(value) },
                        { title: "售价", key: "price", width: 140, render: (_, item) => item.kind === "video" ? <Button type="link" className="!p-0" disabled={!item.video || busy} onClick={() => setVideoPrice(item)}>{item.video ? "查看 / 设置售价" : "待设置视频规则"}</Button> : `${item.credits} 算力 / ${item.kind === "image" ? "张" : "次"}` },
                        { title: "发布", key: "publish", width: 105, render: (_, item) => <div><Switch aria-label={`发布模型 ${item.name}`} checked={item.enabled} disabled={busy || !item.enabled && (!data.channels.find((current) => current.id === item.channelId)?.enabled || item.kind === "video" && !item.video)} onChange={(enabled) => { void saveModel({ ...item, enabled }).catch(() => undefined); }} /><div className="mt-1 text-xs text-muted-foreground">{usable(item) ? "已发布" : item.enabled ? "渠道停用" : "未发布"}</div></div> },
                        { title: "操作", key: "actions", width: 265, render: (_, item) => <Space wrap><Button size="small" disabled={busy} onClick={() => setEditing(item)}>编辑</Button>{item.kind === "video" && data.channels.find((current) => current.id === item.channelId)?.protocol !== "gateway" ? <Button size="small" disabled={busy} onClick={() => setVideoRules(item)}>视频规则</Button> : null}<Button size="small" disabled={busy || !usable(item)} onClick={() => setTesting(item)}>测试生成</Button><Popconfirm title={`移除模型“${item.name}”？`} description="停止新的调用，已有任务和生成记录不受影响。" okText="移除" cancelText="取消" disabled={busy} onConfirm={() => persist({ ...data, models: data.models.filter((current) => current.id !== item.id) })}><Button size="small" danger disabled={busy}>移除</Button></Popconfirm></Space> },
                    ]} />
                    <div className="space-y-3 md:hidden">{filtered.length ? filtered.map((item) => <div key={item.id} className="space-y-3 rounded-lg border border-border p-3">
                        <div className="flex items-center justify-between gap-2"><Typography.Text strong className="min-w-0 break-words">{item.name}</Typography.Text><Switch aria-label={`发布模型 ${item.name}`} checked={item.enabled} disabled={busy || !item.enabled && (!data.channels.find((current) => current.id === item.channelId)?.enabled || item.kind === "video" && !item.video)} onChange={(enabled) => { void saveModel({ ...item, enabled }).catch(() => undefined); }} /></div>
                        <div className="break-all text-xs text-muted-foreground">{item.upstreamModel}</div><div><Tag>{modelKindLabels[item.kind]}</Tag><Typography.Text type="secondary">{channelName(item.channelId)} · {usable(item) ? "已发布" : "不可用"}</Typography.Text></div>
                        <div>{item.kind === "video" ? <Button type="link" className="!p-0" disabled={!item.video || busy} onClick={() => setVideoPrice(item)}>{item.video ? "查看 / 设置视频售价" : "待设置视频规则"}</Button> : `${item.credits} 算力 / ${item.kind === "image" ? "张" : "次"}`}</div>
                        <Space wrap><Button disabled={busy} onClick={() => setEditing(item)}>编辑</Button>{item.kind === "video" && data.channels.find((current) => current.id === item.channelId)?.protocol !== "gateway" ? <Button disabled={busy} onClick={() => setVideoRules(item)}>视频规则</Button> : null}<Button disabled={busy || !usable(item)} onClick={() => setTesting(item)}>测试生成</Button><Popconfirm title="移除此模型？" description="已有任务和记录不受影响。" disabled={busy} onConfirm={() => persist({ ...data, models: data.models.filter((current) => current.id !== item.id) })}><Button danger disabled={busy}>移除</Button></Popconfirm></Space>
                    </div>) : <Empty description={!data.channels.length ? "请先在渠道管理中添加渠道" : "没有符合条件的模型"} />}</div>
                </div> },
                { key: "defaults", label: "默认模型", children: <div className="max-w-2xl space-y-5">
                    <div className="flex items-center justify-between gap-4"><div><Typography.Text strong>向用户开放云端模型</Typography.Text><Typography.Paragraph type="secondary" className="!mb-0">关闭后暂停普通用户的新调用，管理员仍可配置和测试。</Typography.Paragraph></div><Switch aria-label="向用户开放云端模型" checked={data.enabled} disabled={busy} onChange={(enabled) => run({ ...data, enabled })} /></div>
                    <Form layout="vertical" disabled={busy}>
                        {(Object.keys(modelKindLabels) as ModelKind[]).map((value) => <Form.Item key={value} label={`默认${modelKindLabels[value]}模型`}><Select aria-label={`默认${modelKindLabels[value]}模型`} allowClear value={defaults[value] || undefined} placeholder="未设置，用户自行选择" options={data.models.filter((model) => model.kind === value && usable(model)).map((model) => ({ value: model.id, label: `${model.name} · ${channelName(model.channelId)}` }))} onChange={(id) => { originalDefaults.current ??= { ...data.defaults }; setDefaults((current) => ({ ...current, [value]: id || "" })); setDefaultsDirty(true); }} /></Form.Item>)}
                        <Space wrap><Button type="primary" loading={busy} disabled={!defaultsDirty} onClick={() => void saveDefaults()}>保存默认模型</Button><Button disabled={busy || !defaultsDirty} onClick={() => { setDefaults(data.defaults); setDefaultsDirty(false); originalDefaults.current = null; setError(""); }}>放弃修改并重载默认</Button></Space>
                    </Form>
                    <Typography.Paragraph type="secondary">只有已发布且渠道启用的模型可设为默认。停用或移除默认模型时，该项默认选择会清空。</Typography.Paragraph>
                </div> },
            ]} /> : !query.isLoading ? <Empty description="尚未读取到模型配置" /> : null}
        </Card>
        <ModelAccessChannelEditor channel={channel} busy={busy} onCancel={() => setChannel(null)} onSave={async (value) => { await saveChannel(value, channel, channelRevision); setChannel(null); }} />
        <ModelAccessKeyManager channel={keyChannel} busy={busy} checks={checks} openedRevision={keyRevision} onCancel={() => setKeyChannel(null)} onSave={async (value) => { await saveChannel(value, keyChannel, keyRevision); setKeyChannel(null); }} />
        <ModelAccessEditor model={editing} channels={data?.channels || []} busy={busy} onCancel={() => setEditing(null)} onSave={async (value) => { const saved = await saveModel(value, editing); setEditing(null); if (saved.kind === "video" && !saved.video) setVideoRules(saved); }} />
        <GatewayModelEditor managed busy={busy} model={videoDefinition} existingIds={[]} onCancel={() => setVideoRules(null)} onSave={async (definition) => { if (!videoRules) return; const value = { ...videoRules, enabled: false, video: { definition, policy: videoRules.video?.policy || emptyPolicy(videoRules.id) } }; const saved = await saveModel(value, videoRules); setVideoRules(null); setVideoPrice(saved); }} />
        <ModelAccessVideoPrice model={videoPrice} busy={busy} onCancel={() => setVideoPrice(null)} onSave={async (value) => { await saveModel(value, videoPrice); setVideoPrice(null); }} />
        <ModelAccessTest model={testing} onClose={() => setTesting(null)} />
    </div>;
}

