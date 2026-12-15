# OurMemory

OurMemory 是一个供两人使用的自托管回忆相册。两位使用者可以记录往事、保存照片和管理各自的草稿，并通过 EasyTier 在不同设备访问同一台服务器。

公开版使用带署名的纸纹作为默认背景。素材来源及各自的许可证见 [素材说明](public/asset-credits.txt)。

## 下载源码

在 GitHub 页面选择「Code → Download ZIP」并解压，或运行：

```powershell
git clone https://github.com/Summernight0708/OurMemory.git
cd OurMemory
```

下面的命令都在项目目录执行。只想看看界面，可以先跑本机预览。要让两人跨设备访问，从 Windows 部署开始配置。

## 本机预览

安装 Node.js 24，执行 `npm ci`、`npm run dev`，用浏览器打开 `http://127.0.0.1:5173`。预览服务只监听本机，并使用独立的 `data/dev` 空数据库和固定开发身份。正式部署的数据库由 Docker 卷持久化。

`npm test` 验证日期、权限、草稿和备份恢复。`npm run build` 检查 TypeScript 并生成页面。`npm run test:browser` 使用本机 Microsoft Edge 验证桌面和手机流程。

## Windows 上部署

1. 在服务器笔记本和手机上加入同一个 EasyTier 网络。在笔记本的 EasyTier 配置中固定虚拟 IPv4（例如 `10.77.0.10/24`），手机继续自动获取地址。启动 EasyTier 后确认两台设备互通。
2. 启动 Docker Desktop，使用 Docker Engine 28 或更新版本。将 `.env.example` 复制为 `.env`，填写笔记本的 EasyTier IPv4，省略末尾的 `/24`。
3. 在项目目录执行 `node scripts/create-credentials.mjs`。把两组账号名和密码哈希写入 `.env`，分别妥善保存生成的登录密码。A、B 对应原有两位使用者的数据归属。应用首次启动后将账号保存到数据卷内独立的 `accounts.sqlite`。两位使用者可在「设置」中点击个人名片上的铅笔，修改用户名、头像和密码，或设置恋爱开始日期。内容备份与恢复不包含登录凭据。
4. 执行 `docker compose up -d --build`。Caddy 会在 EasyTier 虚拟 IPv4 的 443 端口提供 HTTPS。使用 `docker compose ps` 确认两个服务已运行。EasyTier 须先于站点启动，笔记本需保持运行和联网。
5. 在项目目录执行 `docker compose cp https:/data/caddy/pki/authorities/local/root.crt ./ourmemory-root.crt`，导出本部署的根证书。通过可信方式把这一个公钥证书文件传给另一台设备。在 Windows 将它导入当前用户的「受信任的根证书颁发机构」。在 Android 通过系统「设置」搜索「安装 CA 证书」，选择该文件并按系统提示完成。具体菜单名称随系统版本和品牌变化。
6. 在访问设备上打开笔记本的 HTTPS 地址。用两组账号分别登录，核对共享内容、私人回忆、照片和草稿的访问权限。手机可关闭 Wi-Fi 通过移动数据验收。

用 `docker compose logs ourmemory https` 查看日志。重启 Windows 后，先启动 EasyTier，再启动 Docker Desktop。登录会话保存在服务端，可在重启后继续使用。Caddy 的根证书保存在独立 Docker 卷里，保留该卷可继续使用已安装的证书。

如果回忆之前只保存在 `npm run dev` 的预览站，先从预览站导出完整备份，再在笔记本的正式版备份入口导入。导入会覆盖正式版现有数据，请先核对要保留的那一份。

## 安卓 App

自行部署时，先构建适用于该服务器的 APK。设置页会在安装包发布后显示「下载安卓 App」。

在有 Android SDK Platform 36、Build Tools 36.0.0 和 JDK 的 Windows 上，用 PowerShell 7 执行 `./scripts/build-android.ps1`，必要时通过 `-Sdk` 指定 SDK 路径。脚本读取 `.env` 的虚拟 IP 和导出的 `ourmemory-root.crt`，把验证过签名的安装包发布到 `android/release/OurMemory.apk`。此目录以只读方式挂载给正式服务。

构建完成后，在手机浏览器登录正式站，进入「设置 → 下载安卓 App」，下载并安装。App 内置该部署的根证书，用原来的账号登录即可。手机继续保持 EasyTier 连接。

签名密钥位于 `data/android-signing`，密码文件由当前 Windows 账号保护。请保留签名材料以便后续覆盖更新。发布新 APK 时在 `android/AndroidManifest.xml` 递增 `versionCode`，继续使用原签名密钥。若正式站虚拟 IP 或根证书发生变化，需重新构建 APK。

## 回忆和备忘录

回忆支持照片和 MP4、MOV 视频。每段视频最多 100 MiB，部署容器使用 FFmpeg 生成播放文件和首帧。打开列表时，对方新建或更新的共享条目显示红点，打开条目后标为已读。

## 本机备份

在服务器笔记本上打开网站「设置」，点击「显示本机导入与导出」。点击「导出备份」可下载完整 ZIP。「导入备份」会打开文件选择器，选择后自动检查。检查通过后须在弹窗确认覆盖。浏览器若要求访问本机的权限，仅在服务器笔记本上允许。也可在服务器笔记本直接打开 `http://127.0.0.1:4174`。ZIP 含双方私人内容与草稿，请在受控的本机位置保存。

`npm run dev` 会在设置页直接显示本机导入与导出。预览入口操作当前的开发数据库。

通用图标来自 [Lucide](https://lucide.dev/)，照片查看器来自 [PhotoSwipe](https://github.com/dimsemenov/PhotoSwipe)，弹窗交互使用 [Reka UI](https://github.com/unovue/reka-ui)。许可证随前端构建分发。

## 更新日志

[查看更新记录](update/)

## 许可证

项目源码采用 [MIT 许可证](LICENSE)。第三方素材继续遵循 [各自的许可与署名要求](public/asset-credits.txt)。
