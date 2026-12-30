import { createRouter, createWebHistory } from 'vue-router'
import AccountLinkView from '../views/AccountLinkView.vue'
import { captureAccountLink } from '../services/accountEmail.js'
import LoginView from '../views/LoginView.vue'
import MyPageView from '@/views/MyPageView.vue'
import RecipeView from '../views/RecipeView.vue'
import MyRecipesView from '@/views/MyRecipesView.vue'
import AdminView from '../views/AdminView.vue'
import ShoppingListView from '../views/ShoppingListView.vue'

const routes = [
  { path: '/', redirect: { name: 'login' } },
  { path: '/login', name: 'login', component: LoginView, meta: { guestOnly: true } },
  {
    path: '/forgot-password',
    name: 'forgot',
    component: AccountLinkView,
    meta: { guestOnly: true },
  },
  {
    path: '/account-link',
    name: 'account-link',
    component: AccountLinkView,
    meta: { publicLink: true },
  },
  { path: '/mypage', name: 'mypage', component: MyPageView, meta: { requiresAuth: true } },
  { path: '/recipes', name: 'recipes', component: RecipeView, meta: { requiresAuth: true } },
  { path: '/myrecipes', name: 'myrecipes', component: MyRecipesView, meta: { requiresAuth: true } },
  {
    path: '/admin',
    name: 'admin',
    component: AdminView,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/shoppinglist',
    name: 'shoppinglist',
    component: ShoppingListView,
    meta: { requiresAuth: true },
  },
  { path: '/:pathMatch(.*)*', redirect: '/recipes' },
]

// Rensa engångskoden innan Vue Router sparar den första adressen.
captureAccountLink(window)

const router = createRouter({
  history: createWebHistory(),
  routes,
})

export default router
