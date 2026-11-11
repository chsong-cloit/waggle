import { addons } from 'storybook/manager-api'

// 화면은 창을 다 쓴다 — 아래 덧붙임 판(Controls · Interactions)은 접어 둔 채로 시작한다. 필요하면 `A` 로 연다.
addons.setConfig({ bottomPanelHeight: 0 })
