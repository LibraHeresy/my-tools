import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    {
      path: '/pdf-split',
      name: 'pdf-split',
      component: () => import('./views/PdfSplitView.vue')
    },
    {
      path: '/comic-bubble',
      name: 'comic-bubble',
      component: () => import('./views/ComicBubbleView.vue')
    },
    {
      path: '/image-stitch',
      name: 'image-stitch',
      component: () => import('./views/ImageStitchView.vue')
    },
    {
      path: '/sprite-slice',
      name: 'sprite-slice',
      component: () => import('./views/SpriteSliceView.vue')
    },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

export default router
