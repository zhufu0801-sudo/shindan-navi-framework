# Shindan Navi (故障診断ナビ)

[简体中文](README.md) ｜ [日本語](README.ja.md) ｜ **English**

Helps service staff handle a machine fault from the first call to the finished job. Pick the alarm number, answer a few questions, and get likely causes, steps, whether a visit is needed and which parts to bring. The interface is in Japanese; the built-in guide is in Japanese and Chinese.

![Case page (fictional content)](docs/screenshot.png)

## Try it in your browser first

**[Open the free trial](https://app.zhizhuai.top:8717/?lang=en)**: no sign-up, nothing to install. Companies and customers are fictional, everyone gets their own copy, and AI is limited to 5 uses a day per person. Please do not enter real company names or personal information.

The trial is a separate version with more features and content than this repository. See [this page](https://try.zhizhuai.top/products/en/shindan.html) for an introduction and device requirements.

## Download and run (Windows)

1. Download **[shindan-navi-windows.zip](https://github.com/zhufu0801-sudo/shindan-navi-framework/releases/latest/download/shindan-navi-windows.zip)**, right-click it and choose "Extract All".
2. Open the extracted folder and double-click `start-demo.bat`. Nothing else to install.
3. Your browser opens by itself, already signed in. All alarms, causes and steps are made up, so click anything you like.

If Windows shows a blue warning the first time, click "More info", then "Run anyway". On a company PC that blocks it, ask your administrator. To stop, close the black window.

Older versions are under [Releases](https://github.com/zhufu0801-sudo/shindan-navi-framework/releases). The "Source code" files there are for developers.

**Mac, Linux, or running from source**: see "Run from source" below.

## What it is for

How fast a fault is understood often depends on who picks up the phone. This puts the judgement of experienced staff into one table that others can follow.

- **New staff can take calls**: choose an alarm or symptom, answer questions, get likely causes and steps.
- **Fewer wasted visits**: it tells customer-fixable, remote and on-site cases apart, and lists parts and stock for a visit.
- **Safety first**: with smoke, water leaks or electric shock it stops and shows no steps.
- **Experience stays**: the actual cause is recorded and can improve the table.

**Who it suits**: service, support and field staff at equipment makers and dealers.

## Before using it on a real machine

This is a framework with a little fictional content (3 alarms, 2 symptoms, 8 causes). **The table, alarm numbers and steps are invented.** Replace them with real content and have someone who knows the machine check it.

## Features

- Diagnosis by alarm or symptom: ranked causes, response level, steps, parts and stock
- Cases: owner, visit date, progress, replaced parts, actual cause
- Table editing: draft, check, publish, roll back
- A private link and QR code for customers, showing only steps they are allowed to do
- Optional AI document search (off by default, costs money)

The same input always gives the same result. Ranking comes from scores in the table, not from AI.

## Run from source

You need [Node.js](https://nodejs.org/) 22.16 or later and nothing else.

    git clone https://github.com/zhufu0801-sudo/shindan-navi-framework
    cd shindan-navi-framework
    node server.js --demo --open    # trial: fictional content, signed in as administrator
    node server.js --open           # real use: create the first administrator with the setup code shown

The address is http://localhost:8702/ . To try other roles, sign out and use `service` or `support` (password `demo-pass-2027`).

Machine, part and stock data come from [Gouki Karte](https://github.com/zhufu0801-sudo/gouki-karte-framework). The trial also runs alone, and connects by itself when both trials are running. Connection, AI and backup are described in the [Chinese README](README.md).

## Problems?

Search the [Issues](https://github.com/zhufu0801-sudo/shindan-navi-framework/issues?q=is%3Aissue) first. If it is not there, open a new one and say what happened, how to reproduce it and what computer you use. Leave out customer names, phone numbers and keys.

## Questions and answers

### Does the AI decide the cause?

No. Scores in the rule table rank the causes, so the same input always gives the same result. AI is off by default; when on, it only adds candidates from your registered documents and quotes the original text.

### Can I use it on a real machine as it is?

No. The alarm numbers, causes and steps are made up. Replace them with content for your machine and have somebody who knows it check them.

### Do I also need Gouki Karte?

Not to try it. Real use needs a connection to [Gouki Karte](https://github.com/zhufu0801-sudo/gouki-karte-framework), which supplies the machines, fitted parts and stock.

### Is it free, and can I use it commercially?

Yes to both. The license is GPL-3.0: if you give a modified version to others, you must publish its source too.

## License

[GPL-3.0](LICENSE). You may use, modify and sell it. If you distribute a modified version, publish its source under GPL-3.0 too.

The fonts Noto Sans JP and Inter are under SIL OFL 1.1 (`public/*-LICENSE.txt`); `public/qrcode.js` is MIT.
