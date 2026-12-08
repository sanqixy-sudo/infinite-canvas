# NewToken 特殊竖屏渠道 0.3.1

上传本目录的 `plugin.js` 到 New「任务插件」，核对 key `xiaomeng-newtoken`、版本 `0.3.1`。已有同 key 插件时上传新版本并由管理员激活；原版文件保留。四模型仍固定720p、9:16（720×1280），总Token或输入／输出不同价、预扣与实际用量结算规则不变。

0.3.0在官方宿主上因缺少 `listArtifacts` 被拒绝。本版补齐视频成品列表及 `buildContentRequest`：只有宿主成功且上游有有效成品URL时列出稳定的 `video` 标识；读取只使用GET/HEAD、无凭据请求，不把渠道或浏览器密钥发给视频CDN。Range和条件请求头由New宿主按白名单处理，SSRF校验也由宿主执行；无成品地址或非法URL不能完成任务。

已在官方 **New v1.0.0-rc.47** 执行 `plugin lint` 通过、`plugin test --fixture golden.json` **34/34通过**；本版16项Node业务回归通过，另保留历史0.2.2与算力AI插件回归。本次校验没有访问上游、导入用户New实例或调用收费生成，真实激活、参考素材接收、输出和最终计费仍待验收。

```sh
new-api plugin lint plugin.js
new-api plugin test plugin.js --fixture golden.json
```

宿主样例覆盖真实解码上下文、四个模型、上游转换、私有计费模式持久化、Token预扣/分项结算、缺用量待核对、模型映射拒绝、成品GET/HEAD与凭据隔离。样例中的域名和密钥均为合成值。

完整配置、价格表达式、New全局重试及等待边界见[接入说明](../../../../README.md)。0.3.1继续不支持将公开ID任意映射为其他上游型号；展示名称在画布后台独立填写。不要用此文件替换独立的算力AI按次插件。
