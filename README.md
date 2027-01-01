# 故障診断ナビ

**简体中文** ｜ [日本語](README.ja.md) ｜ [English](README.en.md)

机器出故障时，选报警编号、回答几个问题，就告诉你可能的原因、怎么处理、要不要上门、带什么零件，并一直记录到处理完。界面是日语，使用说明有日语和中文。

![故障診断ナビ的案件页面（虚构内容）](docs/screenshot.png)

## 先在网页里试试

**[打开试用版](https://app.zhizhuai.top:8717/?lang=zh)**：不用注册，也不用安装。里面的公司和数据都是虚构的，每个人用自己的一份，AI 每人每天 5 次。请不要填写真实的公司名和个人信息。

试用版是另外做的，功能和内容比这个仓库多。介绍和设备要求见[这一页](https://try.zhizhuai.top/products/zh/shindan.html)。

## 下载就能用（Windows）

1. 下载 **[shindan-navi-windows.zip](https://github.com/zhufu0801-sudo/shindan-navi-framework/releases/latest/download/shindan-navi-windows.zip)**，右键点它，选「全部解压缩」。
2. 打开解压出来的文件夹，双击 `start-demo.bat`。不用另外装软件。
3. 浏览器会自动打开，已经登录好了。里面的报警、原因和步骤都是编的，随便点。

第一次双击时，Windows 可能弹出蓝色的提示：点「更多信息」，再点「仍要运行」。公司电脑不让运行的，请找管电脑的人。不用了就关掉那个黑色的窗口。

旧版本在 [Releases](https://github.com/zhufu0801-sudo/shindan-navi-framework/releases)。那里的 Source code 是给写程序的人看的，只想用的话不用下。

**Mac、Linux，或想从源代码启动**：看下面的「从源代码启动」。

## 有什么用

机器出故障时，能不能很快判断原因，往往要看接电话的人有没有经验。这个系统把老手的判断整理成一张对应表，让其他人也能照着做：

- **新人也能受理**：选报警编号或现象、回答几个问题，就得到可能的原因和处理步骤。
- **少跑空趟**：先分清是客户自己能处理、远程能处理，还是必须上门；要上门时，先列出该带的零件和库存。
- **先保证安全**：有冒烟、漏水、触电等危险时停止诊断，不显示处理步骤。
- **经验留得下来**：每次的实际原因都会记录，可以用来改进对应表。

**给谁用**：设备厂商或代理商的售后、客服和上门维修人员。

## 用在真机之前

这个仓库是框架：程序、界面、测试，以及少量虚构的占位内容（3 个报警、2 个现象、8 个原因）。**对应表、报警编号和手顺都是虚构的。** 用在真机之前，必须换成实物的内容，并由懂机器的人确认。

## 功能

- 按报警或现象诊断，给出原因的顺序、对应级别（お客様／リモート／訪問）、手顺、要准备的零件和库存
- 案件：担当、访问日、经过、换件登记、实际原因
- 对应表：下书き、检查、公开、退回旧版
- 给客户的专用链接和二维码，只显示获准由客户自己做的手顺
- 可选的 AI 资料检索

## 从源代码启动

需要 [Node.js](https://nodejs.org/) 22.16 以上，没有必装的依赖。

    git clone https://github.com/zhufu0801-sudo/shindan-navi-framework
    cd shindan-navi-framework
    node server.js --demo --open    # 试用：虚构内容，自动以管理员登录，只能在本机打开
    node server.js --open           # 正式：用窗口里显示的「設定コード」建第一个管理员

Windows 也可以双击 `start-demo.bat`（试用）或 `start.bat`（正式），Mac 用 `start.command`。地址是 http://localhost:8702/ 。

试用时想换权限：退出后用 `service` 或 `support` 登录，密码都是 `demo-pass-2027`。

## 和号機カルテ连接

机器、现装零件和库存从 [号機カルテ](https://github.com/zhufu0801-sudo/gouki-karte-framework) 读取。正式使用必须先连接，试用可以不连；两边都用 `--demo` 启动时会自动连上。

1. 在号機カルテ的「設定 → ほかのシステムとの連携」发行可以写入的令牌。
2. 把 `.env.example` 复制成 `.env`，令牌填到 `KARTE_API_TOKEN`，重新启动。

登记换件后，号機カルテ的履历和库存一起更新。它停着时先保存，恢复后自动补送，不会重复登记。

## 判断的规则

- 同样的输入总是得到同样的结果，由对应表的分数决定，不由 AI 决定。
- 勾选危险，或说明里出现冒烟、漏水、触电等词，就停止诊断，不显示原因和手顺。
- 同一台机器 90 天内同一原因出现 2 次，或零件型番未确认，就不让客户自己处理。
- 解除安全装置之类的手顺存不进公开版，规则在 `src/safety.js`。用词判断不可能万全，公开前仍要人看。

## AI（可选，会产生费用）

默认关闭，只搜索已登记的资料。开启后，AI 从搜到的资料里提出最多 3 个原因并附原文，程序会核对原文是否真的存在，对不上的不显示。发送前隐藏客户名、号机番号、电话和邮箱；隐藏靠规则，可能有漏掉的。

运行 `node ai-setup.js` 填入自己的 DeepSeek 密钥，或看 `.env.example` 改用 Claude（要先 `npm install`）。密钥只写进本机的 `.env`，不进 git。

## 数据

正式数据在 `data/`，不进 git，每天自动备份到 `data/backup/`。恢复：先停止，再运行 `node server.js --restore data/backup/文件名.db`。

## 目录

`src/engine.js` 诊断，`src/safety.js` 安全规则，`src/app.js` 接口，`src/karte.js` 和号機カルテ的连接，`src/ai.js` AI，`public/` 界面，`seed/` 占位内容，`test/` 测试（`npm test`）。

二维码由 `public/qrcode.js`（qrcode-generator，MIT）生成，不联网。

## 出了问题

先在 [Issues](https://github.com/zhufu0801-sudo/shindan-navi-framework/issues?q=is%3Aissue) 里搜一下有没有一样的；没有就新建一条，按里面的格子写：发生了什么、怎么做会出现、用的什么电脑。请不要写客户名、电话和密钥。

## 常见问题

### 原因是 AI 判断的吗？

不是。原因的顺序由对应表的分数决定，同样的输入总是同样的结果。AI 默认关闭；打开后只从登记的资料里补充候选，并附原文。

### 可以直接用在真的机器上吗？

不可以。里面的报警编号、原因和手顺都是虚构的，必须换成实物的内容，并由懂那台机器的人确认。

### 一定要和号機カルテ一起用吗？

试用不用。正式使用要连接[号機カルテ](https://github.com/zhufu0801-sudo/gouki-karte-framework)，机器、现装零件和库存从那里读取。

### 收费吗？能商用吗？

免费，可以商用，许可证是 GPL-3.0：把修改版发给别人时，要同样公开源代码。

## 许可证

[GPL-3.0](LICENSE)。可以使用、修改和商用；把修改版发给别人时，要同样按 GPL-3.0 公开源代码。

字体 Noto Sans JP 和 Inter 按 SIL OFL 1.1，见 `public/*-LICENSE.txt`；`public/qrcode.js` 按 MIT。
