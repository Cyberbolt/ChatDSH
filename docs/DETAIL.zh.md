# ChatDSH

这个 bundle 只往预设名册里插入一个预设：**Chat**。它不新增 Host 行、不覆盖、不禁用任何现有行，所以在你选中 Chat 之前，profile 与安装前完全一致；卸载后这个预设也随之消失。

## Chat 会话里有什么

| 行 | 贡献 |
|---|---|
| Persona | 一份完整的 system prompt：一个回答问题、没有工作区的助手，用网络与 Python 解释器。它会替换部署 persona 与所有工具说明段。 |
| `tool-web` | `web_search` 与 `web_fetch`。 |
| 解释器 | `run_python`：跑在 Monty 上、执行前做类型检查的 Python，作用域限于这个预设。 |
| Compaction | 历史压缩、`/compact` 与工具结果裁剪，与 standard 预设相同。 |

其余能力是刻意没有的：没有文件系统工具、没有 shell、没有技能、没有子代理、没有规划、没有目标、没有待办、没有 `ask_user_question`。其他已装 bundle 在 Host 级注册的工具也会按 agent 收窄掉，所以哪怕 profile 里插件很多，Chat 会话也只看得见这三个工具。

## 会话怎么只剩三个工具

预设只能挂载自己要的东西，挡不住 Host 级行注册的、所有 agent 都会继承的工具。ChatDSH 在每个 agent **自己的上下文**上用 `ctx.tools.restrict()` 收窄，并且两种拿到预设的方式都覆盖：

- 创建时就已经绑定 Chat 的 agent（恢复的会话，或带预设的创建请求）：在 `agent/created` 里收窄，早于它的第一个 step；
- 在新建会话页把空白会话切成 Chat 的：预设注册表是**原地重组**这个 agent 的，所以触发点是记录下来的 `agent-preset/selected` 事件，在那里收窄。

把仍是空白的会话切到别的预设时，收窄会被撤销；agent 被回收时收窄自然随之解除。

## `run_python`

代码跑在 Monty worker 里，那是解释器自带的独立进程。同一个会话内状态跨调用保留——变量、函数、import 都还在——每个会话还有一个私有临时目录挂在 `/work`，同时也是工作目录。`/work` 里的文件跨调用保留，会话结束时删除。

解释器是 Monty，属于 Python 3.14 的子集而不是 CPython，模型看到的描述也这么写。依赖钉在 Monty `1.7.x`：`src/monty-subset.ts` 存着描述里重复的那些事实——可导入的标准库模块（`annotationlib`、`asyncio`、`base64`、`binascii`、`bisect`、`collections`、`colorsys`、`copy`、`csv`、`dataclasses`、`datetime`、`decimal`、`fnmatch`、`functools`、`hashlib`、`itertools`、`json`、`keyword`、`math`、`os`、`os.path`、`pathlib`、`posixpath`、`random`、`re`、`stat`、`statistics`、`sys`、`time`、`tomllib`、`typing`、`unicodedata`），以及解析器会拒绝的构造（生成器函数、方法装饰器、`super()`、元类、异常组、PEP 695 类型别名、`async for`、`@=`）。其他标准库模块与第三方包都会抛 `ModuleNotFoundError`；`pip`、网络、子进程与宿主文件系统都不可用。写在 `/work` 里的 Python 文件可以按模块名 import 并被缓存，所以描述里给了 `exec(open(...).read())` 来重跑改过的源码。这正是 Chat 的意义：写代码有用，但没有可损坏的机器。

每次 checkout 都打开 Monty 的类型检查（`typeCheck: true`，concise 诊断），所以每个 snippet 执行前都会先被检查。被拒的 snippet 不执行：模型读到 `run_python.py:行:列: error[规则] …`，按行改掉，而不是先付一次运行时失败的代价。stub 只认识源码里声明过的东西，因此如果一次拒绝**只**由 `unresolved-reference`、`unresolved-attribute`、`import-not-found` 或 `call-non-callable` 组成，就会带 `skipTypeCheck: true` 重跑一次——`exec` 创建的名字、`__init__` 外赋的属性、`from __future__ import annotations` 于是像在 CPython 里一样执行。只带 warning 的诊断（ty 的 `unused-awaitable`、`unused-type-ignore-comment` 等）同样跳过检查重跑，因为 warning 绝不该拦住能跑的代码。其余 error 级规则都保持不执行。解析器拒绝会得到点名构造的错误文案，而不是光秃秃的 `NotImplementedError`。

`print` 出来的文字原样返回；末尾表达式的值以 `[result]` 行返回。失败返回 Python traceback，会话状态仍可继续使用。超过执行或内存预算的调用会被停止并说明原因；需要杀掉 worker 的情况（硬超时、崩溃）会在下次调用时重建，并告诉模型变量与 import 已丢失、但 `/work` 保留。因其他原因放弃的调用同样会丢弃该会话的解释器。

`test/monty-subset.test.ts` 会拿模块清单与钉住的版本对照实际安装的解释器：升级不匹配会让测试失败，直到描述与本页一起更新。

默认预算：每次调用 30 秒执行、256 MiB 内存、100 000 字符输出；可在预设声明里覆盖这一行的 config。

## 不变的部分

内置预设与默认预设、权限预设及其选择器、沙箱策略、工作目录、其他已装 bundle 都不变。Chat 会话在界面上仍然有工作目录和权限选择器；它只是没有任何工具能用到它们。其他 bundle 注册在各自 agent context 上的工具，预设管不到——README 里写了这种情况下还剩什么。

## 卸载

在 **Plugins** 里移除 bundle（或用 `plugin_manager` 的 `remove_bundle`）。`chat` 预设从名册消失，profile 回到之前的组成，不需要任何清理；预设卸载时正在跑的 Python worker 会被停掉。
