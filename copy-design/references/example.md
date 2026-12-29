---
version: alpha
name: Soundings
description: 自然随笔封面，突出两行衬线标题和拱形插图。
colors:
  primary: "#172B2B"
  paper: "#F5F1E7"
  signal: "#CC492E"
typography:
  body:
    fontFamily: Arial
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  action:
    fontFamily: Arial
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
rounded:
  action: 24px
spacing:
  column-gap: 48px
  gutter-narrow: 20px
motion:
  action-feedback:
    duration: 180ms
    delay: 0ms
    timingFunction: ease-out
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    typography: "{typography.action}"
    rounded: "{rounded.action}"
    height: 44px
  button-primary-hover:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.paper}"
---

# Soundings

## Overview

这是根据本地测试页精简的格式示例，只保留部分实测参数，省略了外部证据文件。刊头、两行标题和拱形插图构成杂志封面，唯一的主按钮引导读者向下看索引。参数名为整理建议。只测过单页，跨页复用属于建议。

## Colors

`primary` 对应原站的 `--ink`，用于文字、分隔线和主按钮。暖白 `paper` 兼作页面背景和反色按钮文字。橙红 `signal` 用在悬停和键盘焦点。建议新增栏目先用墨色文字与不同线型区分，保留橙红的交互含义。版面遇到警告时附文字与图形，不能只改颜色。

## Typography

正文宽度上限 36ch。标题为 Georgia 400，字号 `clamp(52px, 6.2vw, 96px)`，行高 0.98，字距 −0.045em。1440 宽时实测 89.28px，390 宽时 52px。

## Layout

主容器居中，最大宽 1136px。宽屏主区扣除列距后按 5∶4 分栏，文字组相对封面垂直居中。实测 820px 及以下改为单列，边距 20px，图文净距 32px。821px 恢复两列。建议在多篇索引里沿用 16/24 正文，先收紧条目间距并让长标题换行。阅读时长保留单位，空间不足时移到题下，避免同时缩小所有文字。

## Elevation & Depth

刊头底边和索引顶边用 1px 实线区分区域。页面没有投影，纵深来自插图中潮池遮住太阳下缘。

## Shapes

44px 高按钮使用 24px 半径呈现半圆端部。封面只有上方两角为 160px 圆角。

## Motion & Micro-interaction

指针进出按钮时仅过渡背景色，两个方向的结束事件均记录 0.18s，尺寸和位置保持不变。首次 Tab 保留深色底，显示 3px 橙红焦点环，偏移 4px。实测悬停文字对比度约 4.08∶1，建议试深一档的背景并复核。

## Voice & Content Strategy

主标题用短句，期号和阅读时长用等宽大写字母，按钮以动词开头并用向下箭头提示页内跳转。

## Components

主按钮文字居中，上下内边距 12px、左右 22px，宽度随内容变化。英文文案下实测 145.69×44px。索引里标题和时长按基线排列。若增设阅读量，建议常驻标题与时长，把简介放进详情。阅读量缩写时提供可轻触或按 Enter 展开的完整次数，关闭后焦点回到原条目。

### 增加一期随笔

沿用标题和插图的主次关系，插图内容可换，拱形只留给封面。新按钮沿用 action 并按文案撑宽。字形回退及中文长标题尚未实测，先在换列两侧核对标题行数和索引是否挤压，再决定是否增加紧凑变体。

## Do's and Don'ts

建议保留标题与插图的视觉比例，窄屏仍让按钮按内容定宽。避免为每段文章加卡片和阴影，以免削弱两条分隔线的作用。
