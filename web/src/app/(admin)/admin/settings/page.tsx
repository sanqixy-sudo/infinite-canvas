"use client";

import { CheckCircleOutlined, DeleteOutlined, FormatPainterOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { json } from "@codemirror/lang-json";
import { App, Button, Card, Col, Drawer, Flex, Form, Input, InputNumber, Row, Segmented, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { settingsEditorValue, mergeSettingsEditorValue } from "./settings-editor";
import { EditorView } from "@uiw/react-codemirror";

import type { WorkflowChannelSettings } from "@/components/workflow/workflow-channel-pane";
import { isWorkflowProtocol, modelChannelDefaultBaseUrls, modelChannelProtocolOptions } from "@/lib/model-channel";
import { fetchAdminSettings, measureAdminStorageProvider, saveAdminSettings, type AdminModelChannel, type AdminModelCost, type AdminSettings, type AdminStorageProvider } from "@/services/api/admin";
import { clearStorageConfigCache as clearMediaStorageConfigCache } from "@/services/file-storage";
import { clearStorageConfigCache as clearImageStorageConfigCache } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false });
const WorkflowChannelPane = dynamic(() => import("@/components/workflow/workflow-channel-pane").then((module) => module.WorkflowChannelPane), { ssr: false });
const jsonEditorTheme = EditorView.theme({
    "&": { backgroundColor: "var(--ant-color-bg-container)", color: "var(--ant-color-text)" },
    ".cm-content": { caretColor: "var(--ant-color-text)", padding: "12px 0" },
    ".cm-line": { padding: "0 18px" },
    ".cm-gutters": { backgroundColor: "var(--ant-color-fill-quaternary)", borderRight: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    ".cm-activeLine": { backgroundColor: "var(--ant-color-fill-quaternary)" },
    ".cm-activeLineGutter": { backgroundColor: "var(--ant-color-fill-quaternary)", color: "var(--ant-color-text)" },
    ".cm-cursor": { borderLeftColor: "var(--ant-color-text)" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--ant-control-item-bg-active)" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--ant-color-fill-quaternary)", border: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    "&.cm-focused": { outline: "none" },
});

const emptySettings: AdminSettings = {
    public: {
        modelChannel: {
            availableModels: [],
            availableWorkflows: [],
            modelCosts: [],
            channels: [],
            defaultModel: "",
            defaultImageModel: "",
            defaultVideoModel: "",
            defaultTextModel: "",
            systemPrompt: "",
            systemPrompts: { image: "", video: "", text: "", workflow: "", workflowAgent: "" },
            allowCustomChannel: false,
            allowUserRemoteChannel: false,
        },
        auth: { allowRegister: true, linuxDo: { enabled: false } },
        storage: { mode: "local", allowUserProvider: false },
    },
    private: { channels: [], promptSync: { enabled: true, cron: "0 0 * * *" }, aiLog: { localDirectReportEnabled: false, cleanup: { enabled: false, retentionDays: 14, cron: "0 3 * * *" } }, auth: { linuxDo: { clientId: "", clientSecret: "" } }, storage: { mode: "local", allowUserProvider: false, allowUserGlobalProvider: true, autoSyncAllAssets: true, providers: [], roundRobinCursor: 0, capacityCheck: { enabled: false, cron: "0 */6 * * *" }, capacityLimitBytes: 9 * 1024 * 1024 * 1024 } },
};
const emptyChannel: AdminModelChannel = { id: "", protocol: "runninghub", name: "", baseUrl: modelChannelDefaultBaseUrls.runninghub, apiKey: "", models: [], weight: 1, timeout: 600, enabled: true, remark: "" };
const emptyS3StorageProvider: AdminStorageProvider = { id: "", name: "", type: "s3", endpoint: "", region: "auto", bucket: "", accessKeyId: "", secretAccessKey: "", publicBaseUrl: "", pathPrefix: "canvas", username: "", password: "", weight: 1, enabled: true, ownerUserId: "", capacityBytes: 0, capacityCheckedAt: "", capacityExceeded: false };
const emptyWebDAVStorageProvider: AdminStorageProvider = { ...emptyS3StorageProvider, name: "", type: "webdav", region: "" };

type SettingsTabKey = "public" | "private";
type EditorMode = "visual" | "json";

export default function AdminSettingsPage() {
    const token = useUserStore((state) => state.token);
    const sessionVersion = useUserStore((state) => state.sessionVersion);
    const mounted = useRef(false), loadSequence = useRef(0), saving = useRef(false);
    const currentSession = () => mounted.current && useUserStore.getState().token === token && useUserStore.getState().sessionVersion === sessionVersion;
    const { message } = App.useApp();
    const [form] = Form.useForm<AdminSettings>();
    const [activeTab, setActiveTab] = useState<SettingsTabKey>("public");
    const [editorMode, setEditorMode] = useState<Record<SettingsTabKey, EditorMode>>({ public: "visual", private: "visual" });
    const [jsonText, setJsonText] = useState<Record<SettingsTabKey, string>>({ public: "", private: "" });
    const [channels, setChannels] = useState<AdminModelChannel[]>([]);
    const [channelForm] = Form.useForm<AdminModelChannel>();
    const [editingChannelIndex, setEditingChannelIndex] = useState<number | null>(null);
    const [isChannelDrawerOpen, setIsChannelDrawerOpen] = useState(false);
    const [workflowChannelDraft, setWorkflowChannelDraft] = useState<AdminModelChannel>(emptyChannel);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [measuringProviderIndex, setMeasuringProviderIndex] = useState<number | null>(null);
    const [localStorageBytes, setLocalStorageBytes] = useState<number | null>(null);
    const [modelCosts, setModelCosts] = useState<AdminModelCost[]>([]);
    const publicWorkflows = Form.useWatch(["public", "modelChannel", "availableWorkflows"], form) || [];
    const storageProviders = Form.useWatch(["private", "storage", "providers"], form) || [];
    const channelWorkflows = useMemo(() => collectChannelWorkflows(channels), [channels]);
    const channelTableData = useMemo(() => channels.map((channel, index) => ({ ...channel, _index: index, _rowKey: `${index}-${channel.name}-${channel.baseUrl}` })).filter((channel) => isWorkflowProtocol(channel.protocol)), [channels]);
    const activeMode = editorMode[activeTab];
    const activeJsonText = jsonText[activeTab];
    const jsonError = activeMode === "json" ? getJsonError(activeJsonText) : "";

    const loadSettings = async () => {
        if (!token) return;
        const sequence = ++loadSequence.current;
        setIsLoading(true);
        try {
            const data = normalizeSettings(await fetchAdminSettings(token));
            if (!currentSession() || sequence !== loadSequence.current) return;
            form.setFieldsValue(data);
            setChannels(data.private.channels);
            setModelCosts(data.public.modelChannel.modelCosts);
            setJsonText({
                public: JSON.stringify(settingsEditorValue(data, "public"), null, 2),
                private: JSON.stringify(settingsEditorValue(data, "private"), null, 2),
            });
        } catch (error) {
            if (!currentSession() || sequence !== loadSequence.current) return;
            message.error(error instanceof Error ? error.message : "读取设置失败");
        } finally {
            if (currentSession() && sequence === loadSequence.current) setIsLoading(false);
        }
    };

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; loadSequence.current++; };
    }, []);
    useEffect(() => {
        form.resetFields(); channelForm.resetFields(); setChannels([]); setModelCosts([]); setJsonText({ public: "", private: "" });
        setIsChannelDrawerOpen(false); setWorkflowChannelDraft(emptyChannel); setIsSaving(false); saving.current = false;
        void loadSettings();
    }, [token, sessionVersion]);

    const changeTab = (nextTab: SettingsTabKey) => {
        setActiveTab(nextTab);
    };

    const saveSettings = async () => {
        if (!token || saving.current || isLoading) return;
        const values = await collectSettings(form, editorMode, jsonText, message);
        if (!values) {
            return;
        }
        if (!currentSession() || saving.current) return;
        saving.current = true;
        setIsSaving(true);
        try {
            const saved = normalizeSettings(await saveAdminSettings(token, values));
            if (!currentSession()) return;
            clearImageStorageConfigCache();
            clearMediaStorageConfigCache();
            const merged = mergeChannelApiKeys(values.private.channels, saved);
            form.setFieldsValue(merged);
            setChannels(merged.private.channels);
            setModelCosts(merged.public.modelChannel.modelCosts);
            setJsonText({
                public: JSON.stringify(settingsEditorValue(merged, "public"), null, 2),
                private: JSON.stringify(settingsEditorValue(merged, "private"), null, 2),
            });
            message.success("已保存");
        } catch (error) {
            if (currentSession()) message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            if (currentSession()) { saving.current = false; setIsSaving(false); }
        }
    };

    const toggleMode = (tab: SettingsTabKey, nextMode: EditorMode) => {
        if (nextMode === "json") {
            setJsonText((current) => ({
                ...current,
                [tab]: JSON.stringify(settingsEditorValue(normalizeSettings(form.getFieldsValue(true)), tab), null, 2),
            }));
            setEditorMode((current) => ({ ...current, [tab]: nextMode }));
            return;
        }
        const parsed = parseTabJson(tab, jsonText[tab], normalizeSettings(form.getFieldsValue(true)));
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        form.setFieldsValue({ [tab]: parsed } as Partial<AdminSettings>);
        if (tab === "private") setChannels((parsed as AdminSettings["private"]).channels);
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        setEditorMode((current) => ({ ...current, [tab]: nextMode }));
    };

    const formatJson = (tab: SettingsTabKey) => {
        const parsed = parseTabJson(tab, jsonText[tab], normalizeSettings(form.getFieldsValue(true)));
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        setJsonText((current) => ({
            ...current,
            [tab]: JSON.stringify(settingsEditorValue({ ...normalizeSettings(form.getFieldsValue(true)), [tab]: parsed }, tab), null, 2),
        }));
    };

    const openChannelDrawer = (index: number | null) => {
        setEditingChannelIndex(index);
        setIsChannelDrawerOpen(true);
        const channel = index === null ? emptyChannel : normalizeChannel(channels[index]);
        channelForm.setFieldsValue(channel);
        setWorkflowChannelDraft(channel);
    };

    const closeChannelDrawer = () => {
        if (saving.current) return;
        setIsChannelDrawerOpen(false);
        setEditingChannelIndex(null);
        channelForm.resetFields();
    };

    const saveChannel = async () => {
        try {
            const values = await channelForm.validateFields();
            if (!currentSession() || saving.current) return;
            const channel = normalizeChannel({ ...workflowChannelDraft, ...channelForm.getFieldsValue(true), ...values });
            if (!isWorkflowProtocol(channel.protocol)) return;
            if (channel.protocol === "runninghub" && (!channel.baseUrl.trim() || (!channel.apiKey.trim() && editingChannelIndex === null))) {
                message.error("请填写 RunningHub Base URL 和积分 API Key");
                return;
            }
            const nextChannels = [...channels];
            if (editingChannelIndex === null) nextChannels.push(channel);
            else nextChannels[editingChannelIndex] = channel;
            await persistChannels(nextChannels);
            if (currentSession()) closeChannelDrawer();
        } catch (error) {
            if (currentSession() && !(error && typeof error === "object" && "errorFields" in error)) message.error(error instanceof Error ? error.message : "保存工作流渠道失败");
        }
    };

    async function persistChannels(nextChannels: AdminModelChannel[]) {
        if (!token) throw new Error("请先登录");
        if (saving.current) throw new Error("正在保存，请稍后操作");
        saving.current = true; setIsSaving(true);
        try {
        const values = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
        const nextChannelWorkflows = collectChannelWorkflows(nextChannels);
        const nextSettings = normalizeSettings({
            ...values,
            public: { ...values.public, modelChannel: { ...values.public.modelChannel, availableWorkflows: filterModels(values.public.modelChannel.availableWorkflows, nextChannelWorkflows.map((item) => item.value)) } },
            private: { ...values.private, channels: nextChannels },
        });
        const saved = normalizeSettings(await saveAdminSettings(token, nextSettings));
        if (!currentSession()) return;
        clearImageStorageConfigCache();
        clearMediaStorageConfigCache();
        const merged = mergeChannelApiKeys(nextChannels, saved);
        setChannels(merged.private.channels);
        setModelCosts(merged.public.modelChannel.modelCosts);
        form.setFieldsValue(merged);
        setJsonText({
            public: JSON.stringify(settingsEditorValue(merged, "public"), null, 2),
            private: JSON.stringify(settingsEditorValue(merged, "private"), null, 2),
        });
        message.success("已保存");
        } finally { if (currentSession()) { saving.current = false; setIsSaving(false); } }
    }

    async function measureStorageProviderAt(index: number) {
        if (!token) return;
        setMeasuringProviderIndex(index);
        try {
            const result = await measureAdminStorageProvider(token, { index });
            if (!currentSession()) return;
            if (index === -1) {
                setLocalStorageBytes(result.bytes);
                message.success(`服务器本地文件占用 ${formatStorageBytes(result.bytes)}`);
                return;
            }
            for (const [key, value] of Object.entries({ capacityBytes: result.bytes, capacityCheckedAt: result.checkedAt, capacityExceeded: result.overLimit })) {
                form.setFieldValue(["private", "storage", "providers", index, key as keyof AdminStorageProvider], value);
            }
            if (result.overLimit) form.setFieldValue(["private", "storage", "providers", index, "enabled"], false);
            const next = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
            setJsonText({ public: JSON.stringify(settingsEditorValue(next, "public"), null, 2), private: JSON.stringify(settingsEditorValue(next, "private"), null, 2) });
            message.success(`已按保存的配置统计容量：${formatStorageBytes(result.bytes)}${result.overLimit ? "，已达到上限并禁用" : ""}`);
        } catch (error) {
            if (currentSession()) message.error(error instanceof Error ? error.message : "容量统计失败");
        } finally {
            if (currentSession()) setMeasuringProviderIndex(null);
        }
    }

    return (
        <main className="p-3 md:p-6">
            <Flex vertical gap={16}>
                <Card variant="borderless">
                    <Flex justify="space-between" align="center" gap={16} wrap>
                        <Tabs
                            activeKey={activeTab}
                            onChange={(key) => changeTab(key as SettingsTabKey)}
                            items={[
                                { key: "public", label: "公开配置（对外暴露）" },
                                { key: "private", label: "私有配置（不会对外暴露）" },
                            ]}
                        />
                        <Space>
                            <Button icon={<ReloadOutlined />} loading={isLoading} disabled={isSaving} onClick={() => void loadSettings()}>
                                刷新
                            </Button>
                            <Button type="primary" icon={<SaveOutlined />} loading={isSaving} disabled={isLoading} onClick={() => void saveSettings()}>
                                保存设置
                            </Button>
                        </Space>
                    </Flex>
                </Card>

                <Card size="small" title="文字、图片、视频与音频模型">
                    <Flex align="center" justify="space-between" gap={16} wrap>
                        <Typography.Text type="secondary">渠道密钥、模型能力、价格、发布及默认模型统一在「模型接入」管理。本页保留系统提示词、账号、存储和工作流配置。</Typography.Text>
                        <Button href="/admin/model-gateway">打开模型接入</Button>
                    </Flex>
                </Card>

                <Card variant="borderless">
                    <Flex justify="space-between" align="center" gap={16} wrap style={{ marginBottom: 16 }}>
                        <Segmented
                            value={activeMode}
                            disabled={isLoading || isSaving}
                            onChange={(value) => toggleMode(activeTab, value as EditorMode)}
                            options={[
                                { label: "可视化编辑", value: "visual" },
                                { label: "手动编辑 JSON", value: "json" },
                            ]}
                        />
                        {activeMode === "json" ? (
                            <Space>
                                {jsonError ? (
                                    <Tag color="error">{jsonError}</Tag>
                                ) : (
                                    <Tag color="success" icon={<CheckCircleOutlined />}>
                                        JSON 格式正确
                                    </Tag>
                                )}
                                <Button icon={<FormatPainterOutlined />} disabled={isLoading || isSaving} onClick={() => formatJson(activeTab)}>
                                    格式化
                                </Button>
                            </Space>
                        ) : (
                            <Typography.Text type="secondary">{activeTab === "public" ? "这些配置会暴露给前端读取" : "这些配置只会在后台保存"}</Typography.Text>
                        )}
                    </Flex>

                    {activeTab === "public" ? (
                        activeMode === "visual" ? (
                            <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false} disabled={isLoading || isSaving}>
                                <Row gutter={16}>
                                    <Col span={24}>
                                        <Form.Item name={["public", "modelChannel", "availableWorkflows"]} label="系统可用工作流" extra="先在私有渠道启用工作流，再在这里勾选对用户开放的工作流">
                                            <Select mode="multiple" showSearch={{ optionFilterProp: ["label", "value"] }} placeholder="请选择系统可用工作流" options={channelWorkflows} />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Typography.Title level={5}>内置/系统提示词</Typography.Title>
                                        <Row gutter={16}>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "image"]} label="生图系统提示词">
                                                    <Input.TextArea rows={4} placeholder="会自动追加在生图提示词前，不在输入框中展示" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "video"]} label="视频系统提示词">
                                                    <Input.TextArea rows={4} placeholder="会自动追加在视频提示词前" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "text"]} label="文本/问答系统提示词">
                                                    <Input.TextArea rows={4} placeholder="用于画布问答、AI 文本等文本模型调用" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflow"]} label="工作流运行系统提示词">
                                                    <Input.TextArea rows={4} placeholder="用于工作流运行时补充统一创作要求" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflowAgent"]} label="工作流创建 Agent 系统提示词">
                                                    <Input.TextArea rows={6} placeholder="控制 AI 创建工作流的输出规范和默认参数" />
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                        <Form.Item name={["public", "modelChannel", "systemPrompt"]} hidden>
                                            <Input />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item name={["public", "auth", "allowRegister"]} label="是否允许用户注册" extra="关闭后隐藏注册入口，注册接口也会拒绝新用户创建" valuePropName="checked">
                                            <Switch />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Typography.Title level={5}>工作流算力点</Typography.Title>
                                        <Table
                                            rowKey="model"
                                            pagination={false}
                                            size="small"
                                            dataSource={[
                                                ...channels.flatMap((channel) => isWorkflowProtocol(channel.protocol) ? (channel.workflows || []).filter((entry) => entry.enabled && publicWorkflows.includes(`workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`)).map((entry) => {
                                                    const model = `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`;
                                                    return { model, label: `${channel.name} · ${entry.title || entry.workflowId}（工作流）`, credits: modelCostCredits(modelCosts, model) };
                                                }) : []),
                                            ]}
                                            columns={[
                                                { title: "工作流", dataIndex: "model", render: (_, item) => <span title={item.label}>{item.label}</span> },
                                                {
                                                    title: (
                                                        <span className="grid leading-tight">
                                                            <span>计费单价</span>
                                                            <span className="text-xs font-normal text-[var(--ant-color-text-secondary)]">未配置不可调用；填 0 表示免费。工作流按次</span>
                                                        </span>
                                                    ),
                                                    dataIndex: "credits",
                                                    width: 220,
                                                    render: (_, item) => (
                                                        <Space.Compact className="!w-full">
                                                            <InputNumber min={0} step={0.01} precision={2} className="!w-full" placeholder="未配置" value={item.credits} onChange={(value) => setModelCost(form, setModelCosts, item.model, value)} />
                                                            <span className="flex h-8 items-center rounded-r-md border border-l-0 border-stone-200 bg-stone-50 px-3 text-sm text-stone-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300">
                                                                点
                                                            </span>
                                                        </Space.Compact>
                                                    ),
                                                },
                                            ]}
                                        />
                                    </Col>
                                </Row>
                            </Form>
                        ) : (
                            <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                                <CodeMirror
                                    value={activeJsonText}
                                    editable={!isLoading && !isSaving}
                                    height="520px"
                                    extensions={[json(), jsonEditorTheme]}
                                    basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                    theme="none"
                                    onChange={(value) => setJsonText((current) => ({ ...current, public: value }))}
                                    style={{ fontSize: 13 }}
                                />
                            </div>
                        )
                    ) : activeMode === "visual" ? (
                        <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false} disabled={isLoading || isSaving}>
                            <Flex vertical gap={12}>
                                <Card
                                    size="small"
                                    title={
                                        <Space>
                                            <img src="/icons/linuxdo.svg" alt="" width={18} height={18} />
                                            Linux.do 登录
                                        </Space>
                                    }
                                >
                                    <Flex vertical gap={14}>
                                        <Typography.Text type="secondary">
                                            本项目接口回调地址是 /api/auth/linux-do/callback，请在 Linux.do 应用后台自行拼接站点前缀。
                                            <Typography.Link href="https://connect.linux.do" target="_blank" rel="noreferrer">
                                                点击此处管理你的 LinuxDO OAuth App
                                            </Typography.Link>
                                        </Typography.Text>
                                        <Row gutter={16}>
                                            <Col xs={24} md={6}>
                                                <Form.Item name={["public", "auth", "linuxDo", "enabled"]} label="开启 Linux.do 登录" valuePropName="checked">
                                                    <Switch />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={9}>
                                                <Form.Item name={["private", "auth", "linuxDo", "clientId"]} label="Linux.do Client ID">
                                                    <Input placeholder="输入 Linux.do OAuth App 的 ID" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={9}>
                                                <Form.Item name={["private", "auth", "linuxDo", "clientSecret"]} label="Linux.do Client Secret">
                                                    <Input.Password placeholder="留空则沿用已保存的密钥" />
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                    </Flex>
                                </Card>
                                <Card size="small" title="提示词定时同步">
                                    <Row gutter={16} align="middle">
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "promptSync", "enabled"]} label="开启定时同步" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={16}>
                                            <Form.Item name={["private", "promptSync", "cron"]} label="Cron 表达式" extra="默认每天 0 点同步内置远程提示词源">
                                                <Input placeholder="0 0 * * *" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                </Card>
                                <Card size="small" title="AI 调用日志">
                                    <Row gutter={16}>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "localDirectReportEnabled"]} label="本地直连日志上报" valuePropName="checked" extra="关闭后本地直连不上报；云端渠道仍默认记录。">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "enabled"]} label="开启自动清理" valuePropName="checked" extra="日志按天写入本地文件，不保存到 SQLite。">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "retentionDays"]} label="保留天数" extra="默认保留 14 天，超过后定时删除对应日期日志文件。">
                                                <InputNumber min={1} precision={0} className="!w-full" />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "aiLog", "cleanup", "cron"]} label="清理 Cron">
                                                <Input placeholder="0 3 * * *" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                </Card>
                                <Card size="small" title="数据存储">
                                    <Row gutter={16}>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "mode"]} label="存储模式" extra="默认本地，切换仅影响后续上传，已有文件继续从原位置读取。">
                                                <Select options={[{ value: "local", label: "本地存储（默认）" }, { value: "r2", label: "R2 / S3 对象存储" }]} />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "allowUserProvider"]} label="允许用户配置 S3/WebDAV" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "allowUserGlobalProvider"]} label="允许登录用户使用站点存储" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={6}>
                                            <Form.Item name={["private", "storage", "autoSyncAllAssets"]} label="自动保存生成与导入素材" extra="登录后按所选模式保存到服务器磁盘或 R2，匿名素材保留在浏览器本地。" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityCheck", "enabled"]} label="定时统计容量" valuePropName="checked">
                                                <Switch />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityCheck", "cron"]} label="容量统计 Cron">
                                                <Input placeholder="0 */6 * * *" />
                                            </Form.Item>
                                        </Col>
                                        <Col xs={24} md={8}>
                                            <Form.Item name={["private", "storage", "capacityLimitBytes"]} label="容量上限(字节)" extra="默认 9GB。本地达到上限后拒绝新上传，R2 统计超限后停用新上传，已有文件仍可读取。">
                                                <InputNumber min={1} className="!w-full" />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                    <Flex align="center" gap={12} wrap className="mb-4">
                                        <Typography.Text type="secondary">本地文件目录：data/storage（Docker 使用 data 持久化挂载）。{localStorageBytes === null ? "" : `当前占用 ${formatStorageBytes(localStorageBytes)}。`}</Typography.Text>
                                        <Button size="small" loading={measuringProviderIndex === -1} onClick={() => void measureStorageProviderAt(-1)}>查看本地容量</Button>
                                    </Flex>
                                    <Form.List name={["private", "storage", "providers"]}>
                                        {(fields, { add, remove }) => (
                                            <Flex vertical gap={12}>
                                                <Button icon={<PlusOutlined />} onClick={() => add(newAdminStorageProvider("s3", storageProviders))}>
                                                    新增 S3/R2 配置
                                                </Button>
                                                <Typography.Text type="secondary">R2 配置完成并启用后再切换模式。已有文件引用的配置请保留，可关闭启用阻止新上传。公开访问域名留空时通过临时凭证读取；填写公开域名代表文件可由该域名公开访问。</Typography.Text>
                                                {fields.map((field) => {
                                                    const provider = storageProviders[field.name] || emptyS3StorageProvider;
                                                    const isWebDAV = provider.type === "webdav";
                                                    const weightField = (
                                                        <Col xs={24} md={3}>
                                                            <Form.Item name={[field.name, "weight"]} label="权重">
                                                                <InputNumber min={1} className="!w-full" />
                                                            </Form.Item>
                                                        </Col>
                                                    );
                                                    return (
                                                        <Card
                                                            key={field.key}
                                                            size="small"
                                                            title={isWebDAV ? "WebDAV" : "S3/R2"}
                                                            extra={
                                                                <Flex gap={8}>
                                                                    <Button size="small" loading={measuringProviderIndex === field.name} onClick={() => void measureStorageProviderAt(field.name)}>
                                                                        统计容量
                                                                    </Button>
                                                                    <Button danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                                                                </Flex>
                                                            }
                                                        >
                                                            <Form.Item name={[field.name, "type"]} hidden>
                                                                <Input />
                                                            </Form.Item>
                                                            <Row gutter={12}>
                                                                <Col xs={24} md={6}>
                                                                    <Form.Item name={[field.name, "name"]} label="名称">
                                                                        <Input placeholder={isWebDAV ? "WebDAV" : "Cloudflare R2"} />
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={isWebDAV ? 8 : 6}>
                                                                    <Form.Item name={[field.name, "endpoint"]} label={isWebDAV ? "WebDAV 地址" : "Endpoint"}>
                                                                        <Input placeholder={isWebDAV ? "https://dav.example.com/webdav" : "https://<account>.r2.cloudflarestorage.com"} />
                                                                    </Form.Item>
                                                                </Col>
                                                                {!isWebDAV && (
                                                                    <>
                                                                        <Col xs={24} md={4}>
                                                                            <Form.Item name={[field.name, "region"]} label="Region">
                                                                                <Input placeholder="auto" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={4}>
                                                                            <Form.Item name={[field.name, "bucket"]} label="Bucket">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                    </>
                                                                )}
                                                                <Col xs={24} md={4}>
                                                                    <Form.Item name={[field.name, "enabled"]} label="启用" valuePropName="checked">
                                                                        <Switch
                                                                            onChange={(checked) => {
                                                                                if (!checked) return;
                                                                                const providers = form.getFieldValue(["private", "storage", "providers"]) || [];
                                                                                const type = form.getFieldValue(["private", "storage", "providers", field.name, "type"]);
                                                                                providers.forEach((item: AdminStorageProvider, i: number) => {
                                                                                    if (i !== field.name && item.type !== type) {
                                                                                        form.setFieldValue(["private", "storage", "providers", i, "enabled"], false);
                                                                                    }
                                                                                });
                                                                            }}
                                                                        />
                                                                    </Form.Item>
                                                                </Col>
                                                                {isWebDAV && weightField}
                                                                {isWebDAV ? (
                                                                    <>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "pathPrefix"]} label="远程目录">
                                                                                <Input placeholder="请输入远程目录" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "username"]} label="用户名">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "password"]} label="密码 / 应用密码">
                                                                                <Input.Password placeholder="留空沿用已保存密码" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={0} md={6} />
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "accessKeyId"]} label="Access Key ID">
                                                                                <Input />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "secretAccessKey"]} label="Secret Access Key">
                                                                                <Input.Password placeholder="留空沿用已保存密钥" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "publicBaseUrl"]} label="公开访问域名">
                                                                                <Input placeholder="可选，不填则走后端代理读取" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={3}>
                                                                            <Form.Item name={[field.name, "pathPrefix"]} label="路径前缀">
                                                                                <Input placeholder="canvas" />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        {weightField}
                                                                    </>
                                                                )}
                                                                <Col xs={24} md={4}>
                                                                    <Form.Item label="已用容量">
                                                                        <Typography.Text>{formatStorageBytes(form.getFieldValue(["private", "storage", "providers", field.name, "capacityBytes"]) || 0)}</Typography.Text>
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={5}>
                                                                    <Form.Item name={[field.name, "capacityCheckedAt"]} label="统计时间">
                                                                        <Input disabled />
                                                                    </Form.Item>
                                                                </Col>
                                                                <Col xs={24} md={3}>
                                                                    <Form.Item name={[field.name, "capacityExceeded"]} label="超限" valuePropName="checked">
                                                                        <Switch disabled />
                                                                    </Form.Item>
                                                                </Col>
                                                            </Row>
                                                        </Card>
                                                    );
                                                })}
                                            </Flex>
                                        )}
                                    </Form.List>
                                </Card>
                                <Button type="primary" icon={<PlusOutlined />} disabled={isLoading || isSaving} onClick={() => openChannelDrawer(null)}>
                                    新增工作流渠道
                                </Button>
                                <Table
                                    rowKey="_rowKey"
                                    pagination={false}
                                    dataSource={channelTableData}
                                    columns={[
                                        { title: "名称", dataIndex: "name", render: (value) => value || "未命名渠道" },
                                        { title: "协议", dataIndex: "protocol", width: 96, render: (value) => <Tag>{value || "openai"}</Tag> },
                                        { title: "状态", dataIndex: "enabled", width: 120, render: (_, item) => <Tag>{`启用 ${(item.workflows || []).filter((entry) => entry.enabled).length} / ${(item.workflows || []).length} 条`}</Tag> },
                                        {
                                            title: "工作流",
                                            dataIndex: "models",
                                            render: (value: string[], item) => (
                                                <Typography.Text ellipsis style={{ maxWidth: 360 }}>
                                                    {(item.workflows || []).map((entry) => entry.title || entry.workflowId).join("、") || "未配置工作流"}
                                                </Typography.Text>
                                            ),
                                        },
                                        { title: "权重", dataIndex: "weight", width: 88 },
                                        { title: "超时", dataIndex: "timeout", width: 96, render: (value) => `${value || 600}s` },
                                        {
                                            title: "操作",
                                            key: "actions",
                                            width: 220,
                                            render: (_, item) => (
                                                <Space size={4}>
                                                    <Button size="small" disabled={isLoading || isSaving} onClick={() => openChannelDrawer(item._index)}>
                                                        编辑
                                                    </Button>
                                                    <Button
                                                        danger
                                                        size="small"
                                                        icon={<DeleteOutlined />}
                                                        aria-label={`删除工作流渠道 ${item.name}`}
                                                        disabled={isLoading || isSaving}
                                                        onClick={() => {
                                                            const nextChannels = [...channels];
                                                            nextChannels.splice(item._index, 1);
                                                            void persistChannels(nextChannels).catch((error) => { if (currentSession()) message.error(error instanceof Error ? error.message : "删除工作流渠道失败"); });
                                                        }}
                                                    />
                                                </Space>
                                            ),
                                        },
                                    ]}
                                />
                            </Flex>
                        </Form>
                    ) : (
                        <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                            <CodeMirror
                                value={activeJsonText}
                                editable={!isLoading && !isSaving}
                                height="520px"
                                extensions={[json(), jsonEditorTheme]}
                                basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                theme="none"
                                onChange={(value) => setJsonText((current) => ({ ...current, private: value }))}
                                style={{ fontSize: 13 }}
                            />
                        </div>
                    )}
                </Card>
                <Drawer
                    title={editingChannelIndex === null ? "新增工作流渠道" : "编辑工作流渠道"}
                    open={isChannelDrawerOpen}
                    size="75vw"
                    onClose={closeChannelDrawer}
                    extra={
                        <Space>
                            <Button disabled={isSaving} onClick={closeChannelDrawer}>取消</Button>
                            <Button type="primary" disabled={isLoading} loading={isSaving} onClick={() => void saveChannel()}>
                                保存
                            </Button>
                        </Space>
                    }
                    destroyOnHidden
                >
                    <Form form={channelForm} layout="vertical" requiredMark={false} initialValues={emptyChannel} disabled={isLoading || isSaving}>
                        <Row gutter={16}>
                            <Col span={12}>
                                <Form.Item name="name" label="渠道名称" rules={[{ required: true, message: "请输入渠道名称" }]}>
                                    <Input />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="protocol" label="协议">
                                    <Select
                                        options={modelChannelProtocolOptions.filter((item) => isWorkflowProtocol(item.value))}
                                        onChange={(protocol: AdminModelChannel["protocol"]) => {
                                            channelForm.setFieldValue("baseUrl", modelChannelDefaultBaseUrls[protocol]);
                                            setWorkflowChannelDraft((current) => ({ ...current, protocol, baseUrl: modelChannelDefaultBaseUrls[protocol] }));
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            <Col span={24} className="mb-3">
                                <WorkflowChannelPane
                                    key={`${editingChannelIndex ?? "new"}:${workflowChannelDraft.id}:${workflowChannelDraft.protocol}`}
                                    channel={workflowChannelDraft as WorkflowChannelSettings}
                                    workflows={workflowChannelDraft.workflows || []}
                                    token={token || ""}
                                    admin={{ index: editingChannelIndex ?? undefined, channel: workflowChannelDraft }}
                                    onChannelChange={(patch) => { channelForm.setFieldsValue(patch); setWorkflowChannelDraft((current) => ({ ...current, ...patch })); }}
                                    onBridgeDeleted={(bridgeId) => {
                                        const nextChannels = channels.map((channel) => channel.protocol === "comfyui" && channel.bridgeId === bridgeId ? { ...channel, bridgeId: "" } : channel);
                                        setChannels(nextChannels);
                                        form.setFieldValue(["private", "channels"], nextChannels);
                                        channelForm.setFieldValue("bridgeId", "");
                                        setWorkflowChannelDraft((current) => current.bridgeId === bridgeId ? { ...current, bridgeId: "" } : current);
                                    }}
                                    onWorkflowsChange={(workflows) => { channelForm.setFieldValue("workflows", workflows); setWorkflowChannelDraft((current) => ({ ...current, workflows })); }}
                                    onBeforeTest={async () => {
                                        const saved = editingChannelIndex === null ? undefined : channels[editingChannelIndex];
                                        if (!saved?.id) throw new Error("请先保存渠道后再测试");
                                        const draft = normalizeChannel({ ...workflowChannelDraft, ...channelForm.getFieldsValue(true) });
                                        if (JSON.stringify(draft) !== JSON.stringify(normalizeChannel(saved))) throw new Error("当前配置有未保存修改，请先保存后再测试");
                                        return saved.id;
                                    }}
                                />
                            </Col>
                            <Col span={24}>
                                <Form.Item name="remark" label="备注">
                                    <Input.TextArea rows={3} />
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Drawer>
            </Flex>
        </main>
    );
}

function normalizeSettings(settings: Partial<AdminSettings> = {}): AdminSettings {
    const privateSetting = normalizePrivateSetting(settings.private);
    return {
        public: {
            ...normalizePublicSetting(settings.public),
        },
        private: privateSetting,
    };
}

function normalizePublicSetting(setting: Partial<AdminSettings["public"]> = {}): AdminSettings["public"] {
    return {
        ...emptySettings.public,
        ...setting,
        modelChannel: {
            ...emptySettings.public.modelChannel,
            ...(setting.modelChannel || {}),
            allowCustomChannel: false,
            availableModels: setting.modelChannel?.availableModels || [],
            availableWorkflows: setting.modelChannel?.availableWorkflows || [],
            modelCosts: normalizeModelCosts(setting.modelChannel?.modelCosts || []),
            channels: setting.modelChannel?.channels || [],
            systemPrompts: {
                ...emptySettings.public.modelChannel.systemPrompts,
                image: setting.modelChannel?.systemPrompts?.image || setting.modelChannel?.systemPrompt || "",
                video: setting.modelChannel?.systemPrompts?.video || "",
                text: setting.modelChannel?.systemPrompts?.text || setting.modelChannel?.systemPrompt || "",
                workflow: setting.modelChannel?.systemPrompts?.workflow || "",
                workflowAgent: setting.modelChannel?.systemPrompts?.workflowAgent || "",
            },
        },
        auth: {
            allowRegister: setting.auth?.allowRegister !== false,
            linuxDo: {
                enabled: setting.auth?.linuxDo?.enabled === true,
            },
        },
        storage: {
            mode: setting.storage?.mode || "local",
            allowUserProvider: setting.storage?.allowUserProvider === true,
        },
    };
}

function normalizeModelCosts(items: Partial<AdminSettings["public"]["modelChannel"]["modelCosts"][number]>[]) {
    return items.filter((item) => item.model).map((item) => ({ ...item, model: item.model || "", credits: Math.max(0, Number(item.credits) || 0) }));
}

function normalizePrivateSetting(setting: Partial<AdminSettings["private"]> = {}): AdminSettings["private"] {
    return {
        ...setting,
        channels: (setting.channels || []).map(normalizeChannel),
        promptSync: {
            enabled: setting.promptSync?.enabled !== false,
            cron: setting.promptSync?.cron || "0 0 * * *",
        },
        aiLog: {
            localDirectReportEnabled: setting.aiLog?.localDirectReportEnabled === true,
            cleanup: {
                enabled: setting.aiLog?.cleanup?.enabled === true,
                retentionDays: Number(setting.aiLog?.cleanup?.retentionDays) || 14,
                cron: setting.aiLog?.cleanup?.cron || "0 3 * * *",
            },
        },
        auth: {
            linuxDo: {
                clientId: setting.auth?.linuxDo?.clientId || "",
                clientSecret: setting.auth?.linuxDo?.clientSecret || "",
            },
        },
        storage: {
            mode: setting.storage?.mode || "local",
            allowUserProvider: setting.storage?.allowUserProvider === true,
            allowUserGlobalProvider: setting.storage?.allowUserGlobalProvider === true,
            autoSyncAllAssets: setting.storage?.autoSyncAllAssets === true,
            providers: (setting.storage?.providers || []).map(normalizeStorageProvider),
            roundRobinCursor: Number(setting.storage?.roundRobinCursor) || 0,
            capacityCheck: {
                enabled: setting.storage?.capacityCheck?.enabled === true,
                cron: setting.storage?.capacityCheck?.cron || "0 */6 * * *",
            },
            capacityLimitBytes: Number(setting.storage?.capacityLimitBytes) || 9 * 1024 * 1024 * 1024,
        },
    };
}

function normalizeStorageProvider(item: Partial<AdminStorageProvider> = {}): AdminStorageProvider {
    const type = item.type === "webdav" ? "webdav" : "s3";
    return {
        ...(type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider),
        ...item,
        id: item.id || "",
        type,
        region: type === "s3" ? item.region || "auto" : "",
        weight: Math.max(1, Number(item.weight) || 1),
        enabled: item.enabled !== false,
        capacityBytes: Number(item.capacityBytes) || 0,
        capacityCheckedAt: item.capacityCheckedAt || "",
        capacityExceeded: item.capacityExceeded === true,
    };
}

function newAdminStorageProvider(type: AdminStorageProvider["type"], providers: AdminStorageProvider[]) {
    const template = type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider;
    return {
        ...template,
        enabled: type !== "s3" && !providers.some((provider) => provider.enabled && provider.type !== type),
    };
}

function normalizeChannel(item: Partial<AdminModelChannel> = {}): AdminModelChannel {
    return {
        ...item,
        id: item.id || "",
        protocol: item.protocol || "openai",
        name: item.name || "",
        baseUrl: item.baseUrl || "",
        apiKey: item.apiKey || "",
        models: item.models || [],
        modelCapabilities: item.modelCapabilities || {},
        parameterTranslation: item.parameterTranslation || "",
        uploadApiKey: item.uploadApiKey || "",
        bridgeId: item.bridgeId || "",
        comfyUrl: item.comfyUrl || "",
        workflowDir: item.workflowDir || "",
        workflows: item.workflows || [],
        weight: Math.max(1, Number(item.weight) || 1),
        timeout: Math.max(1, Number(item.timeout) || 600),
        enabled: item.enabled !== false,
        remark: item.remark || "",
    };
}

function modelCostCredits(items: AdminSettings["public"]["modelChannel"]["modelCosts"], model: string) {
    return items.find((item) => item.model === model)?.credits;
}

function setModelCost(form: any, setModelCosts: (items: AdminModelCost[]) => void, model: string, credits: number | null) {
    const current = (form.getFieldValue(["public", "modelChannel", "modelCosts"]) || []) as AdminSettings["public"]["modelChannel"]["modelCosts"];
    const next = current.filter((item) => item.model !== model);
    if (credits !== null) next.push({ model, credits: Math.max(0, credits) });
    form.setFieldValue(["public", "modelChannel", "modelCosts"], next);
    setModelCosts(next);
}

function mergeChannelApiKeys(currentChannels: AdminModelChannel[], saved: AdminSettings): AdminSettings {
    const channels = saved.private.channels.map((item) => {
        const source = currentChannels.find((channel) => channel.protocol === item.protocol && ((channel.id !== "" && channel.id === item.id) || (channel.name === item.name && channel.baseUrl === item.baseUrl)));
        return { ...item, apiKey: source?.apiKey || item.apiKey, uploadApiKey: source?.uploadApiKey || item.uploadApiKey };
    });
    return {
        public: saved.public,
        private: { ...saved.private, channels },
    };
}

function collectChannelWorkflows(channels: AdminModelChannel[]) {
    return channels.flatMap((channel) => isWorkflowProtocol(channel.protocol) ? (channel.workflows || []).filter((entry) => entry.enabled && entry.provider === channel.protocol).map((entry) => ({ label: `${channel.name} · ${entry.title || entry.workflowId}（工作流）`, value: `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}` })) : []);
}

function uniqueModels(models: string[]) {
    return Array.from(new Set(models.filter(Boolean)));
}

function filterModels(models: string[], options: string[]) {
    const optionSet = new Set(options);
    return uniqueModels(models).filter((model) => optionSet.has(model));
}

function formatStorageBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
    }
    return `${value.toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function parseTabJson(tab: "public", value: string, current: AdminSettings): AdminSettings["public"] | null;
function parseTabJson(tab: "private", value: string, current: AdminSettings): AdminSettings["private"] | null;
function parseTabJson(tab: SettingsTabKey, value: string, current: AdminSettings): AdminSettings[SettingsTabKey] | null;
function parseTabJson(tab: SettingsTabKey, value: string, current: AdminSettings): AdminSettings[SettingsTabKey] | null {
    try {
        return normalizeSettings(mergeSettingsEditorValue(current, tab, JSON.parse(value)))[tab];
    } catch {
        return null;
    }
}

async function collectSettings(form: any, editorMode: Record<SettingsTabKey, EditorMode>, jsonText: Record<SettingsTabKey, string>, message: { error: (value: string) => void }) {
    const values = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
    if (editorMode.public === "json") {
        const publicSetting = parseTabJson("public", jsonText.public, values);
        if (!publicSetting) {
            message.error("公开配置 JSON 格式不正确");
            return null;
        }
        values.public = publicSetting;
    }
    if (editorMode.private === "json") {
        const privateSetting = parseTabJson("private", jsonText.private, values);
        if (!privateSetting) {
            message.error("私有配置 JSON 格式不正确");
            return null;
        }
        values.private = privateSetting;
    }
    values.public.modelChannel.availableWorkflows = filterModels(values.public.modelChannel.availableWorkflows, collectChannelWorkflows(values.private.channels).map((item) => item.value));
    values.public.modelChannel.systemPrompt = values.public.modelChannel.systemPrompts.image || values.public.modelChannel.systemPrompts.text || "";
    return normalizeSettings(values);
}

function getJsonError(value: string) {
    try {
        JSON.parse(value);
        return "";
    } catch (error) {
        return error instanceof Error ? error.message : "JSON 格式不正确";
    }
}
