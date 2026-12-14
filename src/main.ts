import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import './styles.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('./views/CoverView.vue') },
    { path: '/calendar', component: () => import('./views/CalendarView.vue') },
    { path: '/memories', component: () => import('./views/MemoriesView.vue') },
    { path: '/memories/new', component: () => import('./views/MemoryEditorView.vue') },
    { path: '/memories/:id', component: () => import('./views/MemoryDetailView.vue') },
    { path: '/memories/:id/edit', component: () => import('./views/MemoryEditorView.vue') },
    { path: '/anniversaries', component: () => import('./views/AnniversariesView.vue') },
    { path: '/memos', component: () => import('./views/MemosView.vue') },
    { path: '/memos/new', component: () => import('./views/MemoEditorView.vue') },
    { path: '/memos/trash', component: () => import('./views/MemoTrashView.vue') },
    { path: '/memos/:id', component: () => import('./views/MemoEditorView.vue') },
    { path: '/settings', component: () => import('./views/SettingsView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/calendar' },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (to.path === from.path) return
    return savedPosition ?? { top: 0 }
  },
})

createApp(App).use(router).mount('#app')
