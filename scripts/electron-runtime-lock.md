# 固定 Electron 运行时

`electron-runtime-lock.json` 固定 Electron **44.4.3 / win32 / x64**，仅用于 `prepare-runtime`、开发启动前准备和构建流程；应用内的账号操作不执行运行时哈希检查。

- 官方发行 ZIP：[`electron-v44.4.3-win32-x64.zip`](https://github.com/electron/electron/releases/download/v44.4.3/electron-v44.4.3-win32-x64.zip)
- 官方发行资产元数据：[`v44.4.3 release API`](https://api.github.com/repos/electron/electron/releases/tags/v44.4.3)，本轮只读取小型 JSON。
- 官方资产 SHA-256：`790a355b684d5c7cc8dc3cdd8c4cca7c4b2d054685427c7554a956879a82e70b`。
- 清单中的 73 个展开文件哈希来自本项目既有、已用于回归的 44.4.3 运行时；其历史来源见 `docs/source-provenance.md` 和 `runtime/runtime-source.json`。原缓存 ZIP 目前已不存在，本轮没有重下大文件，也没有把这些哈希宣称为本轮重新下载 ZIP 后推导的结果。

自动缓存只选择清单指定的 ZIP；显式 `ELECTRON_ZIP` 同样校验文件名和官方 SHA-256，即使已有 runtime 也不会忽略错误的显式输入。新增解压先写独立临时目录，逐文件校验后才提交。既有 runtime 检查版本及全部锁定文件；不符时明确报错，保留目录，不自动覆盖。

升级 Electron 版本时须重新核对官方发行件及展开文件，并运行本项目 Electron 回归后更新清单。不能只改 `version` 字符串。`resources/app` 是项目生成入口，不属于官方文件清单。

隔离单元验证：`node --test tests/runtime-lock.test.cjs`。只读验证当前运行时：`node -e "require('./scripts/prepare-runtime.cjs').validateRuntime(require('path').resolve('runtime'))"`。以上命令均不启动 Electron。
