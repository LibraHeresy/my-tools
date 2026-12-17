<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import { prefetchRoute } from './router'
</script>

<template>
  <div class="shell">
    <aside class="sidebar">
      <RouterLink to="/" class="brand">
        <span class="brand-mark">M</span>
        <span class="brand-text">
          <span class="brand-name">My Tools</span>
          <span class="brand-sub">桌面工具箱</span>
        </span>
      </RouterLink>

      <nav class="nav">
        <div class="nav-label">工具</div>
        <RouterLink to="/" class="nav-item" exact-active-class="active">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M3 9.5 10 3l7 6.5" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M5 8.8V17h10V8.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>工具首页</span>
        </RouterLink>
        <RouterLink
          to="/pdf-split"
          class="nav-item"
          @pointerenter="prefetchRoute('/pdf-split')"
          @pointerdown="prefetchRoute('/pdf-split')"
          @focus="prefetchRoute('/pdf-split')"
        >
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M5 2.5h6.5L15 6v11.5H5z" stroke-linejoin="round" />
            <path d="M8.5 10.5h3M8.5 13.5h3M11.5 2.5V6H15" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>PDF 拆分</span>
        </RouterLink>
        <RouterLink
          to="/comic-bubble"
          class="nav-item"
          @pointerenter="prefetchRoute('/comic-bubble')"
          @pointerdown="prefetchRoute('/comic-bubble')"
          @focus="prefetchRoute('/comic-bubble')"
        >
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
            <path
              d="M3 5.5C3 4.4 3.9 3.5 5 3.5h10c1.1 0 2 .9 2 2v6c0 1.1-.9 2-2 2H9l-3.5 2.8V13.5H5c-1.1 0-2-.9-2-2z"
              stroke-linejoin="round"
            />
            <path d="M7 7.5h6M7 10h4" stroke-linecap="round" />
          </svg>
          <span>漫画气泡</span>
        </RouterLink>
        <RouterLink
          to="/image-stitch"
          class="nav-item"
          @pointerenter="prefetchRoute('/image-stitch')"
          @pointerdown="prefetchRoute('/image-stitch')"
          @focus="prefetchRoute('/image-stitch')"
        >
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
            <rect x="3" y="4" width="6" height="12" rx="1.5" />
            <rect x="11" y="4" width="6" height="12" rx="1.5" />
          </svg>
          <span>图片拼接</span>
        </RouterLink>
        <RouterLink
          to="/sprite-slice"
          class="nav-item"
          @pointerenter="prefetchRoute('/sprite-slice')"
          @pointerdown="prefetchRoute('/sprite-slice')"
          @focus="prefetchRoute('/sprite-slice')"
        >
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
            <rect x="3" y="3" width="6" height="6" rx="1.2" />
            <rect x="11" y="3" width="6" height="6" rx="1.2" />
            <rect x="3" y="11" width="6" height="6" rx="1.2" />
            <rect x="11" y="11" width="6" height="6" rx="1.2" />
          </svg>
          <span>精灵图切分</span>
        </RouterLink>
      </nav>

      <div class="sidebar-foot">
        <span class="dot" />
        <span>本地运行 · 数据不上传</span>
      </div>
    </aside>

    <main class="content">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  height: 100vh;
  background:
    radial-gradient(1200px 600px at 85% -10%, rgba(0, 113, 227, 0.08), transparent 60%),
    var(--bg);
}

.sidebar {
  width: var(--sidebar-width);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 20px 14px 16px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 8px 18px;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  color: #fff;
  font-weight: 700;
  font-size: 17px;
  background: linear-gradient(145deg, #0a84ff, #0055c4);
  box-shadow: 0 4px 12px rgba(0, 91, 190, 0.3);
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}

.brand-name {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.brand-sub {
  font-size: 11px;
  color: var(--text-tertiary);
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
}

.nav-label {
  padding: 8px 10px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-tertiary);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 38px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 13.5px;
  font-weight: 500;
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out);
}

.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.nav-item.active {
  background: var(--bg-elevated);
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06), 0 0 0 1px rgba(0, 0, 0, 0.04);
}

.nav-item.active svg {
  color: var(--accent);
}

.nav-badge {
  margin-left: auto;
  font-size: 10px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-hover);
  color: var(--text-tertiary);
}

.sidebar-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 12px 10px 0;
  font-size: 11.5px;
  color: var(--text-tertiary);
  border-top: 1px solid var(--border);
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34c759;
  box-shadow: 0 0 0 3px rgba(52, 199, 89, 0.16);
}

.content {
  flex: 1;
  min-width: 0;
  height: 100vh;
  overflow-y: auto;
  overflow-x: hidden;
}

</style>
