# LetFate Web 组件库

用户站通过 `@fateclaw/chat-ui/ui` 引用控件。[入口](index.ts) 和 [样式](ui.css) 在同一目录维护。[用户站全局样式](../../../../../apps/web/app/globals.css) 接入 Tailwind 及组件主题，业务页面只负责布局。弹层通过 portal 挂载在 body 上，基础颜色和字体在文档根节点定义，正文、抽屉和弹层共享主题。

## 如何选控件

| 使用场景 | 组件 | 交互约定 |
| --- | --- | --- |
| 提交、取消、次要动作 | [Button](button.tsx) | 使用 primary、secondary、ghost、danger 表达层级。提交中设置 loading，按钮会锁定并报告忙碌状态 |
| 单个图标 | [IconButton](controls.tsx) | label 必填，常规触控区域为 44 × 44 像素 |
| 执行动作、跳转 | [ActionRow 和 LinkRow](controls.tsx) | 图标、文字、右侧状态共用对齐方式。链接保留浏览器原生跳转行为 |
| 搜索、状态筛选 | [SearchField 和 FilterGroup](controls.tsx) | 用于历史和反馈记录。筛选状态由所在页面维护 |
| 少量互斥选项 | [ChoiceGroup](controls.tsx) | 两个或三个选项共用滑动指示块，更多选项自动换行。原生 radio 拥有整个点击区，标题使用 legend |
| 长选项列表 | [OptionPicker](controls.tsx) | 在表单内展开。Escape 收起并归还焦点，外层弹窗继续打开 |
| 语言选择 | [PreferenceRow](controls.tsx) | 整行可点击，紧邻入口弹出列表。对勾指示当前值，选择或按 Escape 后焦点回到入口，页面高度不变 |
| 表单输入 | [FieldLabel、Input 和 TextArea](controls.tsx) | 标签单独可读，使用 label 或 aria-label。日期和时间保留设备输入能力 |
| 费用选择、列表操作 | [Popover](popover.tsx) | 跟随触发器与可见视口，点击外部或 Escape 关闭。用 children 参数提供的 close 结束操作 |
| 页面分组、状态和空列表 | [共享样式](surfaces.css) 和 [EmptyState](empty-state.tsx) | 内容卡用 `ui-surface`，状态对照用 `ui-facts`，可操作的行集中在 `ui-list-group` |
| 账户页签 | [WorkspaceTabs](../../../../../apps/web/components/ui/workspace-tabs.tsx) | 图标配短标签，支持方向键、Home、End 和链接定位，切换保留输入与焦点 |
| 列表翻页 | [Pagination](controls.tsx) | 仅在有多页时显示，禁用首尾越界动作。历史和反馈共用 |
| 多步骤任务 | [BottomSheet](bottom-sheet.tsx) 和 [SheetActions](controls.tsx) | 手机底部展开，桌面居中。顶部返回与关闭分开，内容独立滚动，底部保留主操作。stepKey 变化时把焦点和滚动位置移到顶部 |

## 示例

```tsx
import { BottomSheet, Button, ChoiceGroup, SheetActions } from '@fateclaw/chat-ui/ui';

<BottomSheet
  open={open}
  title={title}
  onBack={backToCatalog}
  onClose={close}
  busy={loading}
  footer={
    <SheetActions>
      <Button type="button" disabled={!valid} loading={loading} onClick={preview}>
        {actionLabel}
      </Button>
    </SheetActions>
  }
>
  <ChoiceGroup title={fieldName} options={options} value={value} onChange={setValue} />
</BottomSheet>
```

## 移动布局和动效

- [MobileLayout 和 PageHeader](../../../../../apps/web/components/ui/mobile-layout.tsx)根据键盘后的可见高度调整对话与浮层。手机二级页保留返回、标题和当前动作，桌面保留全局导航。
- [面板手势](panel-motion.ts)按距离和速度判断是否关闭，纵向滚动与横向收起分开。前进、返回通过 stepKey 和 stepDepth 区分，调整容器高度时保持文字比例。
- [ChartGlyph](chart-glyph.tsx)用于工具和原盘摘要。每个图形都配文字，六爻结果使用实际爻值。
- 样式使用 `--ui-press`、`--ui-glide`、`--ui-enter` 和 `--ui-exit` 表达由短到长的操作反馈及退场。表层使用 `--ui-glass` 和 `--ui-glass-filter`，正文与原盘使用实色。组件应同时检查减少动态效果、减少透明度和高对比度模式。
- [键盘与手势测试](../../../../../apps/web/tests/components/ai-chat/mobile-layout.test.tsx)复现 Safari 在展示键盘时平移页面的情况。[历史测试](../../../../../apps/web/tests/app/history.test.tsx)覆盖归档、恢复和离开页面后撤销失效。

## 维护与检查

- 设置、记忆、反馈、历史和钱包使用 `ui-page`、`ui-page-head`、`ui-block`。输入区与提交操作使用 `ui-form`、`ui-submit`。标题、辅助字和空列表分别由页面标题、`ui-muted`、`ui-blank` 统一控制。
- [个人导航测试](../../../../../apps/web/tests/components/issues/personal-navigation.test.tsx)覆盖菜单范围、旧档案入口、语言切换、反馈草稿和失败重试。
- [排盘入口](../../../../../apps/web/components/ai-chat/chart-catalog.tsx) 只列出服务端允许的术数。[排盘面板](../../../../../apps/web/components/ai-chat/paipan-sheet.tsx) 管理预览与提交，[草稿状态](../../../../../apps/web/components/ai-chat/paipan-sheet-state.ts) 按术数隔离。新增排盘方式复用表单字段和现有提交流程。
- 颜色、圆角、控件高度、边距、焦点与动效在组件库维护。修改主题需检查浅色、深色、减少动态效果，以及手机和桌面的日夜山水裁切。中文标题与回答的字体由[用户站样式](../../../../../apps/web/app/typography.css)加载，管理站嵌入的会话沿用宿主样式。
- [组件与状态测试](../../../../../apps/web/tests/components/ai-chat/chart-dialog.test.tsx) 覆盖菜单、单选组、禁用及草稿。运行中检查小屏、软键盘、长标签、嵌套弹层、焦点恢复和完整预览。
- 按[六爻预览示例](../../../../../docs/letfate/README.md#试算一卦)检查工具面板、参数输入和结果卡。修改共享组件后，在管理站的消息详情中核对相同盘面的显示效果。
