<script setup lang="ts">
import { RouterLink } from 'vue-router'
</script>

<template>
  <div class="home">
    <header class="hero">
      <div class="eyebrow">MY TOOLS</div>
      <h1>小而顺手的桌面工具</h1>
      <p>本地运行、开箱即用。PDF 拆分、漫画气泡、图片拼接、精灵图切分，全都顺手。</p>
    </header>

    <section class="cards">
      <RouterLink to="/pdf-split" class="card tool-card available">
        <div class="card-icon pdf">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7">
            <path d="M6 3h8l4 4v14H6z" stroke-linejoin="round" />
            <path d="M10 12h4M10 15.5h4M14 3v4h4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
        <div class="card-body">
          <div class="card-head">
            <h2>PDF 拆分</h2>
            <span class="pill ready">可用</span>
          </div>
          <p>奇偶页、按页数对半、勾选页面、按页码范围拆分，支持合并导出或逐页导出。</p>
        </div>
        <span class="card-arrow">→</span>
      </RouterLink>

      <RouterLink to="/comic-bubble" class="card tool-card available">
        <div class="card-icon comic">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7">
            <path
              d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5z"
              stroke-linejoin="round"
            />
            <path d="M8.5 8.5h7M8.5 11.5h4.5" stroke-linecap="round" />
          </svg>
        </div>
        <div class="card-body">
          <div class="card-head">
            <h2>漫画气泡</h2>
            <span class="pill ready">可用</span>
          </div>
          <p>在无限画布上导入 AI 漫画，手动添加对白气泡、拖动排版，并框选区域导出为图片。</p>
        </div>
        <span class="card-arrow">→</span>
      </RouterLink>

      <RouterLink to="/image-stitch" class="card tool-card available">
        <div class="card-icon stitch">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7">
            <rect x="4" y="5" width="6.5" height="14" rx="1.5" />
            <rect x="13.5" y="5" width="6.5" height="14" rx="1.5" />
          </svg>
        </div>
        <div class="card-body">
          <div class="card-head">
            <h2>图片拼接</h2>
            <span class="pill ready">可用</span>
          </div>
          <p>多张图片按顺序横向或纵向拼接，可按张数分组，尺寸不一自动按比例缩放。</p>
        </div>
        <span class="card-arrow">→</span>
      </RouterLink>

      <RouterLink to="/sprite-slice" class="card tool-card available">
        <div class="card-icon sprite">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7">
            <rect x="4" y="4" width="7" height="7" rx="1.5" />
            <rect x="13" y="4" width="7" height="7" rx="1.5" />
            <rect x="4" y="13" width="7" height="7" rx="1.5" />
            <rect x="13" y="13" width="7" height="7" rx="1.5" />
          </svg>
        </div>
        <div class="card-body">
          <div class="card-head">
            <h2>精灵图切分</h2>
            <span class="pill ready">可用</span>
          </div>
          <p>自动识别透明或白色背景上的小精灵，裁掉多余空白，按顺序导出为独立 PNG。</p>
        </div>
        <span class="card-arrow">→</span>
      </RouterLink>
    </section>

    <section class="note">
      <span class="note-dot" />
      <span>所有处理都在本机完成，文件不会离开你的电脑。</span>
    </section>
  </div>
</template>

<style scoped>
.home {
  max-width: var(--page-max);
  margin: 0 auto;
  padding: 64px 48px 48px;
  animation: fade-up 320ms var(--ease-out);
}

.eyebrow {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: var(--accent);
  margin-bottom: 10px;
}

.hero h1 {
  font-size: 38px;
  line-height: 1.15;
  letter-spacing: -0.03em;
  font-weight: 700;
}

.hero p {
  margin-top: 12px;
  font-size: 15px;
  color: var(--text-secondary);
  max-width: 520px;
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 18px;
  margin-top: 40px;
}

.card {
  position: relative;
  display: flex;
  gap: 16px;
  padding: 22px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(18px);
}

.tool-card.available {
  transition:
    transform var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out),
    border-color var(--dur) var(--ease-out);
}

.tool-card.available:hover {
  transform: translateY(-2px);
  border-color: rgba(0, 113, 227, 0.3);
  box-shadow: var(--shadow-pop);
}

.tool-card.coming {
  opacity: 0.72;
}

.card-icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 13px;
  flex-shrink: 0;
}

.card-icon.pdf {
  color: #fff;
  background: linear-gradient(145deg, #ff5f57, #d70015);
}

.card-icon.comic {
  color: #fff;
  background: linear-gradient(145deg, #0a84ff, #0055c4);
}

.card-icon.stitch {
  color: #fff;
  background: linear-gradient(145deg, #34c759, #1f8f3a);
}

.card-icon.sprite {
  color: #fff;
  background: linear-gradient(145deg, #af52de, #7b2fbe);
}

.card-body {
  flex: 1;
  min-width: 0;
}

.card-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.card-head h2 {
  font-size: 16.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.card-body p {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}

.pill.ready {
  color: var(--success);
  background: var(--success-soft);
}

.pill.soon {
  color: var(--text-tertiary);
  background: var(--bg-hover);
}

.card-arrow {
  position: absolute;
  right: 22px;
  bottom: 22px;
  color: var(--text-tertiary);
  font-size: 18px;
  transition: transform var(--dur) var(--ease-out);
}

.tool-card.available:hover .card-arrow {
  transform: translateX(3px);
  color: var(--accent);
}

.note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 36px;
  font-size: 12.5px;
  color: var(--text-tertiary);
}

.note-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34c759;
}
</style>
