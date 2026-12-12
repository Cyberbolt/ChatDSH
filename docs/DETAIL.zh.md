# ChatDSH

这个 bundle 只往预设名册里插入一个预设：**Chat**。它不新增 Host 行、不覆盖、不禁用任何现有行，所以在你选中 Chat 之前，profile 与安装前完全一致；卸载后这个预设也随之消失。

## Chat 会话里有什么

| 行 | 贡献 |
|---|---|
| Persona | 一份完整的 system prompt：一个回答问题、没有工作区的助手，用网络与 Python 解释器。它会替换部署 persona 与所有工具说明段。 |
| `tool-web` | `web_search` 与 `web_fetch`。 |
| 解释器 | `run_python`：只属于这个预设的沙箱 Python 解释器。 |
| Compaction | 历史压缩、`/compact` 与工具结果裁剪，与 standard 预设相同。 |

其余能力是刻意没有的：没有文件系统工具、没有 shell、没有技能、没有子代理、没有规划、没有目标、没有待办、没有 `ask_user_question`。其他已装 bundle 在 Host 级注册的工具也会按 agent 收窄掉，所以哪怕 profile 里插件很多，Chat 会话也只看得见这三个工具。

## 会话怎么只剩三个工具

预设只能挂载自己要的东西，挡不住 Host 级行注册的、所有 agent 都会继承的工具。ChatDSH 在每个 agent **自己的上下文**上用 `ctx.tools.restrict()` 收窄，并且两种拿到预设的方式都覆盖：

- 创建时就已经绑定 Chat 的 agent（恢复的会话，或带预设的创建请求）：在 `agent/created` 里收窄，早于它的第一个 step；
- 在新建会话页把空白会话切成 Chat 的：预设注册表是**原地重组**这个 agent 的，所以触发点是记录下来的 `agent-preset/selected` 事件，在那里收窄。

把仍是空白的会话切到别的预设时，收窄会被撤销；agent 被回收时收窄自然随之解除。

## `run_python`

代码跑在 Monty worker 里，那是解释器自带的独立进程。同一个会话内状态跨调用保留——变量、函数、import 都还在——每个会话还有一个私有临时目录挂在 `/work`，同时也是工作目录。`/work` 里的文件跨调用保留，会话结束时删除。

它是 Python，不是 CPython：标准库的很大一部分可用（`json`、`re`、`math`、`statistics`、`collections`、`itertools`、`functools`、`datetime`、`pathlib`、`csv`、`hashlib`、`base64`、`typing` 等），但第三方包、`pip`、网络、子进程与宿主文件系统都不可用。这正是 Chat 的意义：写代码有用，但没有可损坏的机器。

`print` 出来的文字原样返回；末尾表达式的值以 `[result]` 行返回。失败返回 Python traceback，会话状态仍可继续使用。超过执行或内存预算的调用会被停止并说明原因；需要杀掉 worker 的情况（硬超时、崩溃）会在下次调用时重建，并告诉模型变量与 import 已丢失、但 `/work` 保留。因其他原因放弃的调用同样会丢弃该会话的解释器。

默认预算：每次调用 30 秒执行、256 MiB 内存、100 000 字符输出；可在预设声明里覆盖这一行的 config。

## 不变的部分

内置预设与默认预设、权限预设及其选择器、沙箱策略、工作目录、其他已装 bundle 都不变。Chat 会话在界面上仍然有工作目录和权限选择器；它只是没有任何工具能用到它们。其他 bundle 注册在各自 agent context 上的工具，预设管不到——README 里写了这种情况下还剩什么。

## 卸载

在 **Plugins** 里移除 bundle（或用 `plugin_manager` 的 `remove_bundle`）。`chat` 预设从名册消失，profile 回到之前的组成，不需要任何清理；预设卸载时正在跑的 Python worker 会被停掉。
