import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

const viewLoaders: Record<string, () => Promise<unknown>> = {
  '/pdf-split': () => import('./views/PdfSplitView.vue'),
  '/comic-bubble': () => import('./views/ComicBubbleView.vue'),
  '/image-stitch': () => import('./views/ImageStitchView.vue'),
  '/sprite-slice': () => import('./views/SpriteSliceView.vue')
}

// 鼠标悬停 / 键盘聚焦导航时提前拉取对应视图的分包，点击后切换更顺滑。
export function prefetchRoute(path: string): void {
  const loader = viewLoaders[path]
  if (!loader) return
  void loader().catch(() => undefined)
}

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    {
      path: '/pdf-split',
      name: 'pdf-split',
      component: viewLoaders['/pdf-split']
    },
    {
      path: '/comic-bubble',
      name: 'comic-bubble',
      component: viewLoaders['/comic-bubble']
    },
    {
      path: '/image-stitch',
      name: 'image-stitch',
      component: viewLoaders['/image-stitch']
    },
    {
      path: '/sprite-slice',
      name: 'sprite-slice',
      component: viewLoaders['/sprite-slice']
    },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

export default router
