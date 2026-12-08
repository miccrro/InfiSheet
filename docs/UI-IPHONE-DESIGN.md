# iPhone 风格与图文对齐规则

范围：统一既有界面的视觉层，不改功能、画布坐标、数据格式和操作顺序。用户已要求整体采用 iPhone 风格。本轮沿用深色模式，适配桌面创作工具的信息密度。

## 参考与落地

- [Apple Icons](https://developer.apple.com/design/human-interface-guidelines/icons)：一致的视觉大小和线重；非对称图标允许极小的光学位移。
- [Apple Typography](https://developer.apple.com/design/human-interface-guidelines/typography)：明确文字层级，重要图标随文字尺寸增长。
- [Apple Layout](https://developer.apple.com/design/human-interface-guidelines/layout)：用对齐、留白和分组表达层级，让布局适应窗口。
- [Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)：浮动导航使用透明材质，内容面板保持可读。

这些是网页上的实现规则，不等同于原生 UIKit 或 Dynamic Type。保留项目现有 SVG 图标，不引入平台专属字体文件或 SF Symbols 素材。

## 设计约定

1. 系统字体优先，中文回退到苹方、微软雅黑；正文、标题、说明形成清晰层级。数字使用等宽数字。
2. 深色分组背景、较亮的内容面板、细分隔线；蓝色表达主操作和选中状态，红色保留给删除和错误。
3. 圆角按控件、分组、浮层三档定义。透明和模糊只用于悬浮导航；不改变画布背景设置。
4. 同行图标使用固定槽位，文字按同一行高居中；间距由相对字号的 token 计算，禁止在标签里塞空格调位置。
5. 图标以现有组件尺寸为下限，文字变大时按 em 增长。无标签按钮保持正方形，竖向 Dock 和紧凑模式继续隐藏标签。
6. `data-symbol` 标记由共享 `icon()` 输出；下载、播放等非对称图标使用百分比位移，随实际大小缩放。独立 `translate` 不覆盖原有定位 transform 或旋转动画。
7. 标签在支持 `text-box` 的浏览器里裁掉字体多余行框；其他浏览器使用统一行高回退。补偿不应用于输入内容、多行提示词或用户画布文本。
8. 悬停、选中、禁用、键盘焦点沿用同一几何布局。触屏下普通操作热区至少 44px；缩略图上的关闭角标保留紧凑布局。

## 实施与验收

顺序：先建立动态字号和间距的失败用例，再实现共享样式与图标标记，最后走查各界面。

- `node tests/e2e/ui-alignment.mjs`：文字/图标列、字号变化、光学补偿、两种密度、横竖 Dock、各主要界面与窄屏；截图输出 `tests/.tmp/ui-alignment/`。
- `npm run lint`、`npm run check`、`npm test`、`npm run test:e2e`：既有静态与回归检查。
- 保持隐藏元素隐藏；上传卡、缩略图、画布内容等特殊布局不被同行图文规则改成横排。

视觉覆盖集中在 `static/ios.css`，基础结构仍在 `style.css`。后续视觉修改应使用这套 token，避免在基础样式末尾继续叠局部补丁。

## 本轮验证记录

- 静态检查通过，冒烟测试 145/145。
- 对齐专项通过：12/16/24px 文字对应图标缩放、图文间距、百分比光学位移、按钮状态不跳动、素材卡上下排列、两种密度、四方向停靠、320/390/768/1024/1440px 设置布局、触屏 44px 热区、主按钮文字对比度和控制台异常。
- 独立浏览器用例通过：资产库缩放、故事板、文本工具条、自由旋转、多角度。
- 默认完整回归 326/327。唯一中断是资产缩略图测试对视频格调用 `querySelector('img').getAttribute()`；切回 HEAD 的原样式可复现同一中断（326/327）。没有改动该资产业务或掩盖失败。
- `generation.mjs` 另有读取未挂载元素的既有异常，原样式下同样可复现。补充离线运行共 561 项：552 通过、1 跳过、8 失败；失败涉及连接地址与资产操作，其中地址断言固定要求默认的 8188 端口，资产失败尚未进一步归因。不能据此宣称全套回归通过。
- 浏览器验证使用桌面 Chromium 与触屏模拟；尚未进行 iPhone Safari 真机检查。
