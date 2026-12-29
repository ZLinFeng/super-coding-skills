# 采集参数与报告说明

所有命令在文档目录运行。每次默认生成 `design-evidence/run-*`。用 `--out` 指定尚不存在的新目录。保持同一浏览器、DPR、语言和主题再比较结果。复测时不要覆盖旧图。

## 选取模式

| 目的 | 参数与范围 |
| --- | --- |
| 单页 | 默认采三档，首档额外生成 `responsive.json`。用 `--sizes 1280x900,1281x900` 指定宽高。单纯补拍时可用 `--no-responsive`。 |
| 跨页 | 例如 `--page /pricing --page /contact`。只选已确定的同源公开代表页，按顺序写到 `page-2/`、`page-3/`。额外页仅测首档，不继承主页面的选择器。需要额外宽度或等待条件时独立补拍。 |
| 定点采样 | `--wait-for 'main h1'` 等初始目标可见，`--wait-after-scroll 'main article:last-child img'` 在滚动完成后等关键内容。`--inspect 'main, section, h1'` 按区域优先采样最多 24 个目标。指定实际 CSS 选择器。 |
| 状态 | `--hover '#cta'`、`--tabs 2`、`--scroll 640`、`--menu 'header button[aria-haspopup=dialog]'` 互斥。只取状态视口及 JSON。不能混用跨页和滚动后等待。 |
| 环境 | `--dark` 测系统深色偏好。`--mobile` 模拟移动 UA 与触屏，默认 390×844。它和单纯改宽不同，不自动探测断点。 |

`--menu` 只用于已经确认用途、匹配唯一可见且带 `aria-expanded="false"` 的站点导航按钮。不要用在账号操作、表单或不明控件上。桌面悬停后按 Escape。触屏尝试点原按钮或覆盖其位置的展示遮罩，不能安全命中时回退 Escape。最多尝试展开三次。按 `menu.initial/open/restored` 和三张图核对，检查 `attempts`、`closeInput`、`closeTarget`、`focus` 与 `scrollRestored`。未能定位真实面板时即使 ARIA 改变也需手动确认。不能把 Escape 恢复算成触摸关闭成功。

## 截图与加载

- `meta` 含时间、最终路径、环境与提示。`readiness` 记录当前生效样式表、字体、首屏图片、有限动画与布局。网络 load 事件超时后仍检查视觉条件。导航超时或样式表缺失时最多导航三次。生效样式表仍缺失时仅作排错，不能纳入结论。
- `fullPage.coverage.stops` 是根文档滚动范围，最多 48 步、约 40 秒。`contentReady` 表示等待条件及常见加载标记的检查结果。页面滚到底不保证异步内容都已绘制。检查 `afterScroll.headings/added/assets` 与初始采样是否有差异，必要时补拍。
- `fullPage.images` 最多检查 300 张参与布局的图片，索引对应当时的 `document.images`。逐一核对坐标、固有尺寸、解码、可见性和 `issues`。对至少 80×80 的图片在长图上取样，颜色范围过窄时标为 `possibly-blank`，纯色素材也可能触发。检查 `initialIssues`、`retries` 和最终结果。至多复访八处。CSS 背景、视频、画布、嵌入框架和动态文字仍要看图。
- 页面可能在全屏主容器中独立滚动。出现 `fullPage.scrollport` 时，根图只代表文档根节点，按 `stops[].file` 查看分段截图。检查实际位置、`sampled`、`limitations` 与 `restored`。仅探测约一屏高的根文档下占据主要视口的纵向滚动区。最多连续拍 14 档，更长时取 6 个代表点。滚动区间覆盖无法排除吸顶遮挡、局部滚动区或仍在补载的内容。
- 超过 16000px 单边或 3200 万像素会跳过长图。用 `--scroll` 分段补拍。轮播、布局位移和吸顶遮挡必须注明滚动位置。看不到关键资源时明确未验证，不能把空白解释为设计留白。

## 区域、断点与角色

- `regions` 记录来源、候选数和保留数。`nodes[].region` 关联区域，`category` 区分标题、控件、链接、卡片、媒体等，`embedded` 标记推测为嵌入演示的元素。用 `mediaKind` 结合实际图像核对主要介质。推断性分区可能误判隐藏导航或插图。检查末段与页脚是否采全。
- `rect` 为文档坐标的 CSS px，对照视口图时减去滚动量。`css` 为计算值，`renderedFonts` 为抽样字形来源。检查 `hasLineBreak` 和实际可用行宽。`layoutRules` 只提供候选声明。`variables` 优先保留设计用途的根变量，最多 512 项。不要用声明替代绘制值。
- `responsive.json` 按媒体条件优先测试相邻像素，另对结构变化区间做有限二分。查看 `samples`、`breakpoints[].changes`、两侧截图及 `untested`。仅保留变化较多的六组截图。空 `conditions` 只能说明观察到布局变化，可能由容器、自动换列或脚本引起。截图外的区域对照坐标并用 `--scroll` 补拍。
- `patterns.json` 在首档按最终 URL 路径去重。通过 `examples[].page` 找 `pages[].file`，用 `node` 取对应文件的 `nodes`，均从 0 开始。核对 `shared` 与 `local` 的页面、表面、角色和变体。相同值不代表相同用途，重复导航不能证明正文通用。额外 URL 重定向、报错或缺完整样式时检查实际覆盖页数。
- `patterns.json` 的 `actionFamilies` 把有明确底色和文字、前景与底色及圆角相同的重复操作聚在一起。对照 `variants` 中的字号、实测高度、内距和来源索引，查看链接与按钮能否共享外观。`pageCount` 含公共导航等区域，`contentPageCount` 只统计正文。自动分区、透明层下方的实际背景和操作优先级都需要对照截图复核。纯文字入口、图形按钮和渐变等另查节点，不能从缺席推断其不重要。
- `patterns.json` 的 `colorUsage.colors` 以计算色值列出 `uses`。按 `property`、`role`、`surface` 与 `examples` 回查前景、底色、边线和图形来源。文字的 `background` 只表示本元素着色，`review` 提示透明度、实际底层、图片、伪元素或 SVG 根节点需要额外核对。祖先叠色、实际覆盖面积和语义需看图确认。
- 常规视口的 `density.groups` 记录初次采样时表格、列表、动作或网格的代表项。对照 `text`、`medianHeight`、`firstRowItems`、`rowGap`、`columnGap`、`visibleCells` 和截图。首排数量是按顶边估算的样本数，无法代表所有 CSS 轨道。检查 `coverage`、`limitations`，补查晚加载、横滑和多行内容。`ellipsisRisks` 仅标出单行风险，通过位置回查原图。

采集退出码非零时，逐页读取仍然生成的证据并单独重跑失败项。即使退出码为零也要核对提示。交付前另运行 DESIGN.md 校验。

## 跨页复用与补拍

同档证据可离线重算。将下例脚本名换成技能内 [compare.mjs](../scripts/compare.mjs) 和 [validate.mjs](../scripts/validate.mjs) 的绝对路径。显式列出文件，失败页换成补拍成功的文件，输出到新文件。相对路径以运行目录为准。

```sh
node compare.mjs home/1440x900.json pricing/1440x900.json form/1440x900.json > patterns-new.json
node validate.mjs DESIGN.md --patterns patterns-new.json
```

- 以首份可用记录的域名与协议、视口、DPR、主题、移动模拟和语言为比较条件。看 `reuse.skipped` 核查异环境、重复路径、非默认状态和加载失败。样式表缺失、字体加载中或出错的页面会排除。图片、字体与占位内容还要目测。分开重算不同环境，不能把它们相加当作页面数。
- `regions[].scope` 区分页内区块、站点外框和演示。普通卡片内部的 header 可以属于正文。旧采样只能从选择器保守推断。节点 `textSource=descendant` 表示只有后代有文字，需找到真正绘字的元素。多行链接容器、缺少明确行高等也会列在 `reuse.review`。
- `reuse.frames` 分开列页头、导航、内容主区的计算宽度、上限、内距和定位，栏位另有实测高度。每种组合每页只留一个例子。查看相同高度下定位是否变化，区分顶栏总高、内部导航、局部标题及侧栏，结合断点图确认收起阈值。不要把整页高度当布局参数。
- `reuse.typography` 按计算字体栈、字号、字重、行高、字距、字形和可变轴的组合分组。`contexts` 列角色、前景色和各页代表节点，`examples[].page/node` 从 0 开始。`crossPage` 是同一候选角色出现在多页且样本文字集合有别，`repeatedBlock` 提示重复文案，`sharedValue` 仅证明数值复现，`local` 只有一页。`reuse.families` 的 `fixed`、`changes` 和 `variants` 可按角色反查差异。文本分组和角色均属启发式，不能替代截图判断。
- `--patterns` 额外用 npm 的 `yaml@2.9.1` 解析文件头。只检查 `crossPage` 的字号、字重和行高是否在同一 YAML 条目出现。支持 px 字号与 px 或数值倍数行高，行高比到 0.01px。看 `checks.reuse` 中的 `missing`、`matched`、`unboundActions` 和无法换算的 `unmeasured`。若 `ambiguousMetrics` 非空，按候选 ID 与 YAML 路径逐条核对同数值的不同字族、字距和用途。仅有相同数值或组件引用不能保证字体、语义、配色与变体正确。遗漏提示是复核项，单独记录，不计入官方错误。

## 从记录到设计判断

先问正在决定哪个角色的样式，再挑代表性正例和例外。可用简短索引把页面、视口、节点编号和交互截图放在采集目录。主文保留关键测量条件和差异，避免整表搬运。桌面出现的侧栏若影响窄屏选择，直接为该页面补一次 `--sizes 768x1024,390x844 --no-responsive`，不能借用首页的断点。

对窄列名称和带省略号的单行文字，除了观察截图，还可用 Range 的浮点宽度与实际可用内容宽度核对，扣除边框、内距和并排图标。`scrollWidth` 与 `clientWidth` 都会取整，相等时仍可能发生截断。尝试打开详情或展开，确认完整内容能否恢复。

对照 `density.groups[].inViewport` 与截图统计同屏完整样本，注意遮挡和抽样上限。`density.compactNumbers` 定位带数量级的短写，控件、辅助名、标题和展开属性只提供线索。回看原文，排除非数值单位等误报。用已确认安全的查看操作分别试轻触、Tab 与键盘激活，记录打开内容及关闭后的焦点。没有可比原值时只能说明显示精度。

`density.numericOverflowRisks` 保存最多八处短数值越过所属按钮或表格单元格左右边界超过 1 CSS px 的样本，总数见 `coverage.numericOverflowCount`。按定位与截图复核相邻文字间距和裁切。它不覆盖所有格式、变换、主动横滑或复杂排版，越界也不一定意味着文字已经重叠。

默认保留区域、节点、首屏、长图、滚动加载记录、跨页候选和主页面的断点 JSON。只有确实需要逐项分析时才看[可选精细采集](replica.md)。
