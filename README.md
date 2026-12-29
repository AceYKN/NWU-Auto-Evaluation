# 西北大学自动评教

适用于西北大学教务系统「教学评价 → 学生评价」页面的 Tampermonkey 用户脚本。

**[前往 Greasy Fork 安装或更新](https://greasyfork.org/zh-CN/scripts/562622)** · [安装 Tampermonkey](https://www.tampermonkey.net/) · [反馈问题](https://github.com/AceYKN/NWU-Auto-Evaluation/issues)

> [!WARNING]
> 脚本默认填写 **100 分和随机评语** 并进行「保存」操作，不提交，请根据真实上课体验逐项修改。**提交后无法撤回。**

## 安装

1. 在浏览器中[安装](https://www.tampermonkey.net/)并启用 Tampermonkey。
2. 点击上方链接，在 Greasy Fork 页面选择「安装此脚本」，然后在 Tampermonkey 中确认。
3. 刷新教务系统页面。

如果浏览器只显示源码，请检查 Tampermonkey 是否已启用并获准运行用户脚本。

## 使用

| 控件 | 作用 |
| --- | --- |
| 自动评价并保存 | 只给空白评分填 100 分，只在评语为空时补充随机评语。保留草稿中已有的分数（包括 0 分）和评语。跳过已评完、已提交的项目。 |
| 一键提交 | 检查是否还有未完成项目。全部完成后，需再次确认才会依次提交。 |
| 收起 / 评教 | 收起面板或从右侧边缘展开。浏览器会记住选择，收起不会暂停任务。 |

## 自动更新

脚本统一在 Greasy Fork 发布，Tampermonkey 会按你的更新设置从 Greasy Fork 检查和下载新版本。


## 测试与反馈

反馈时请附脚本版本、浏览器、当前页数和错误提示。请遮挡姓名、学号、教师信息及评教内容，不要上传登录凭据或 Cookie。

[MIT License](LICENSE)
