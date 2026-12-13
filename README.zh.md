# ChatDSH

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供的一个可选 **Chat** 预设：只做问答与计算，用网络和沙箱里的 Python 解释器，别的能力一概没有。

ChatDSH 不加工作区、不加文件系统工具、不加 shell，也不接管其他插件的工具。它不改内置预设、默认预设、权限、沙箱与工作目录——装上只是往名册里多一个预设，卸掉就没了。

## 安装

要求：DSH `0.2.2-rc.5` 或更新（`engines.dsh`）、Node.js 22.18 或更新，平台为 macOS（arm64/x64）、Linux（x64/arm64，glibc 或 musl）或 Windows（x64）。Python 解释器按平台以可选依赖分发，`npm install` 会自动选对；它钉在 Monty `1.7.x`，因为模型看到的说明描述的就是这个版本的模块集与语法。

在本仓库里：

```sh
npm install          # 安装解释器；`prepare` 会把 src/ 编译到 lib/
```

然后把 bundle 装进 profile——**Plugins → Add plugin** 选这个目录，或在会话里：

```
plugin_manager  action: install_bundle  target: /absolute/path/to/ChatDSH
```

装好后 **Plugins** 里出现这个 bundle，新建会话的预设名册里多出 `Chat`，不需要重启 DSH。

## Chat 预设

| 行 | 贡献 |
|---|---|
| Persona | 完整的 system prompt：回答问题、用网络、用 Python 计算。替换部署 persona 与所有工具说明段。 |
| `tool-web` | `web_search` 与 `web_fetch`。 |
| 解释器 | `run_python`，跑在 Monty 上、执行前做类型检查的 Python。 |
| Compaction | 历史压缩、`/compact` 与工具结果裁剪，与 standard 预设相同。 |

其余能力刻意没有：没有 `bash`/`pwsh`，没有 `read`/`write`/`edit`/`glob`/`grep`，没有技能、子代理、规划、目标、待办、`ask_user_question`。其他已装 bundle 在 Host 级注册的工具也会按 agent 收窄掉，所以 Chat 会话恰好只看得见这三个工具——无论会话是创建时就选了 Chat，还是在新建会话页上切过去的（机制见 `docs/DETAIL.zh.md`）。

选其他预设的会话完全不受影响：收窄由 Chat 预设自己的作用域按 agent 完成。

## `run_python`

```
run_python(code: string) -> text
```

Python 跑在 Monty 的 worker 进程里，不在 Host 里：

- **同一会话内状态跨调用保留**：变量、函数、类、import 都在。每次调用相当于 REPL 的下一句，所以可以分步搭起计算，而不是每次重来。
- **`/work` 是会话私有临时目录**，也是工作目录：`open('notes.txt', 'w')` 写的是 `/work/notes.txt`，`pathlib`、`csv`、`json` 看到的是同一批文件。文件跨调用保留，会话结束时删除。
- **是 Monty，不是 CPython**：解释器是 [Monty](https://pydantic.dev/docs/monty/) 沙箱，属于 Python 3.14 的子集。标准库模块恰好是：`annotationlib`、`asyncio`、`base64`、`binascii`、`bisect`、`collections`、`colorsys`、`copy`、`csv`、`dataclasses`、`datetime`、`decimal`、`fnmatch`、`functools`、`hashlib`、`itertools`、`json`、`keyword`、`math`、`os`、`os.path`、`pathlib`、`posixpath`、`random`、`re`、`stat`、`statistics`、`sys`、`time`、`tomllib`、`typing`、`unicodedata`。其他标准库模块与第三方包都会抛 `ModuleNotFoundError`；没有网络、没有 `pip`、没有子进程，也看不到文件系统的其他地方。写在 `/work` 里的 `.py` 文件可以按模块名 import，且 import 会被缓存，所以改完源码重跑要用 `exec(open('/work/helpers.py').read())`。
- **执行前先做类型检查**：每个 snippet 都过 Monty 自带的 `ty` 检查。被拒的 snippet 不执行，诊断（`run_python.py:行:列: error[规则] …`）回给模型去改。检查器看不见运行时才出现的名字——`exec`、`__init__` 外赋的属性、`from __future__ import annotations`——所以只因这类名字/import 被拒、或只是 warning 级提示的 snippet，会跳过检查重跑，照常执行。
- **Monty 1.7 的解析器会拒绝少数写法**：生成器函数（`yield`）、方法装饰器（`@classmethod`、`@staticmethod`、`@property`）、`super()`、元类、异常组（`except*`）、PEP 695 类型别名、`async for`、`@=`。推导式、生成器表达式、`async`/`await`、`match`、dataclasses 可用；模型写到被拒的写法时，工具会点名是哪个构造。
- **输出**：`print` 的文字原样返回，末尾表达式以 `[result]` 行返回；什么都没打印且返回 `None` 时回 `(no output)`。
- **失败**返回 Python traceback，会话仍可继续。超过执行或内存预算的调用会说明原因；必须杀掉 worker 的情况会在下次调用重建，并说明变量与 import 已丢失、`/work` 保留。

每次调用的默认预算：30 秒执行、256 MiB 内存、100 000 字符输出。可以在预设声明里覆盖（或用 profile patch 覆盖 `interpreter` 这一行）：

```yaml
- id: preset-chat
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: chat
    order: 5
    plugins:
      # … persona 与 tool-web 保持不变 …
      - id: interpreter
        name: chatdsh
        config:
          feedTimeoutSeconds: 60
          maxMemoryBytes: 536870912
```

可用的键：`maxMemoryBytes`、`feedTimeoutSeconds`、`requestTimeoutSeconds`、`maxOutputChars`、`maxProcesses`、`checkoutTimeoutSeconds`、`staleTempDirMaxAgeHours`。都必须是正的有限数，计数类必须是整数。覆盖一行 config 是整体替换，所以要保留的字段要一起写。

## 不变的部分

- 内置预设、它们的顺序、默认预设。
- 权限预设与选择器：Chat 会话界面上仍然有一个，但它没有任何会经过权限闸门的工具——Python 跑在 Monty 自己的沙箱里。
- 工作目录与 system prompt 里的 `Current working directory: …`：这是 Host 级段落，预设删不掉；只是 Chat 没有能用它的工具。
- 其他已装 bundle、它们的行与设置。

已知残留：把工具注册到 agent 自身 context（而不是 Host 级）的 bundle，不在 `ctx.tools.restrict()` 的能力范围内。当前装着的 bundle 都没有这么做；将来若出现，那些工具也会出现在 Chat 会话里。

## 卸载

**Plugins → 移除**，或：

```
plugin_manager  action: remove_bundle  target: chatdsh
```

`chat` 预设从名册消失，profile 回到之前的组成，正在跑的 Python worker 随预设停止。已经选过 Chat 的会话保留对话记录，新会话不再提供该预设。

## 开发

用 TypeScript 写，开启 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax`；`tsc` 编译成 `lib/` 里的 ESM。构建产物要提交：profile 是链接这个目录，不会自己构建——改了 `src/` 之后要跑 `npm run build`。

```sh
npm install          # 同时执行 `prepare` → npm run build
npm run build        # src/ → lib/（JS + 声明 + source map）
npm run typecheck    # 源码与测试，只检查不产出
npm test             # 先构建，再用 node --test 跑 TypeScript 测试
npm pack --dry-run
```

测试导入的是构建后的 `lib/`，所以跑的就是 profile 实际加载的代码。测试需要 Node 22.18+（类型剥离）；覆盖配置校验、Python 值格式化、patch 与清单、对照实际安装版本的 Monty 子集事实、以及真实解释器会话（状态、`/work`、类型检查、失败、限额、清理）。

源码结构：`src/interpreter.ts` 管 worker 池、类型检查与会话状态，`src/tool.ts` 是模型可见的工具定义，`src/monty-subset.ts` 是工具定义与测试共用的子集事实，`src/restrict.ts` 做按 agent 的工具收窄，`src/format.ts` 负责 Python 值的渲染，`src/config.ts` 是这一行的配置，`src/contracts.ts` 从已发布的包里推导 Harness 的契约类型（只是开发依赖——运行时它们从 DSH 安装里解析）。

CI 在 Node 22.18 与 24 上跑测试、做类型检查，并在 `lib/` 与 `src/` 不一致时失败。

预设行由预设注册表加载，不走 profile 的插件列表，所以 DSH 不会热替换它的模块：改了 `src/` 要重启 DSH 才生效（`dsh_reload` 会把这些模块报成 `unmanaged-plugin`）。在 Host 环境里设 `CHATDSH_DEBUG=1` 可把工具收窄的过程写到 `/tmp/chatdsh-debug.log`，平时是静默的。

英文文档见 [README.md](README.md)；bundle 详情页是 `docs/DETAIL.zh.md`。

## 许可证

MIT。
