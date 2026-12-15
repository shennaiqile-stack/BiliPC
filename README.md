# BiliPC

轻量级 Windows 桌面端 B 站客户端，内置手机端推荐流与竖屏短视频体验，并针对电脑宽屏重新设计了磨砂玻璃桌面 UI。

## 直接下载（Windows 免安装单文件）
👉 **[点击下载 BiliPC.exe (约 10 MB)](https://github.com/shennaiqile-stack/BiliPC/raw/main/release/BiliPC.exe)**（无需 Python 环境，下载后直接双击运行）

## 核心特性
- **手机端个性推荐流**：接入 App 端推荐流，支持「换一换」、无限加载与「不感兴趣」反馈。
- **抖音 PC 风格竖屏短视频**：全幅沉浸剧场、左上角自动淡化信息栏、右侧磨砂竖排互动栏、可折叠评论抽屉、后 3 条视频本机内存预加载、鼠标滚轮 / `↑` `↓` 切视频、左键长按 `2.0x` 倍速。
- **全画质 DASH 播放 & 多镜像容错**：支持 360P ~ 1080P60 / 4K / HDR / 8K 全画质切换、音画 MSE 硬解同步、死节点自动熔断切换备用镜像。
- **GPU 实时 AI 超分**：基于 WebGL2 着色器的 60fps 实时超分（标准 / 强力 / 动漫线条重建），宽屏视频、短视频、直播间全支持，快捷键 `U` 快速切换。
- **完整实时弹幕系统**：60fps Canvas 渲染，支持手机端同款弹幕调节面板（按类型屏蔽、显示区域、不透明度、字号、速度、同屏密度），全屏完整保留弹幕与超分。
- **直播间**：9 大分区筛选、HLS 直播流播放、直播画质切换、实时直播弹幕飘屏与互动发送。
- **完整社区功能**：扫码登录、关注动态、热门榜单、14 个分区排行、我的收藏夹、稍后再看、历史记录自动同步、UP 主空间（投稿 + 动态）、点赞/投币/收藏/一键三连、评论区 B 站官方表情包与高清大图一键复制、手机端同款分享面板。
- **可调节主页外观**：深浅色主题切换、内置氛围预设与本地自定义壁纸（模糊度 / 压暗 / 磨砂透明度实时可调）。

## 运行方式
### 方式一：直接运行（需 Python 3.10+）
```bash
pip install -r requirements.txt
python server.py
```
或双击 `启动 BiliPC.vbs` 无黑框启动（会自动使用 PATH 中的 `pyw -3` / `pythonw` / `python`，无需手动改路径）。

> 依赖说明：源码运行需要 `requests`（见 `requirements.txt`）；仅下载 `BiliPC.exe` 的用户无需安装 Python 或任何依赖。

### 方式二：打包为独立单文件 EXE
```bash
pip install pyinstaller
python -m PyInstaller --noconfirm --onefile --noconsole --name "BiliPC" --icon "bili_pc.ico" --add-data "static;static" server.py
```
生成的 `dist/BiliPC.exe` 仅约 10 MB，脱离 Python 环境可直接双击运行。
