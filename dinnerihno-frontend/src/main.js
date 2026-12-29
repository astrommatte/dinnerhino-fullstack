import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'
import { installAuthGuard } from './router/authGuard.js'
import { useAuthStore } from './stores/useAuthStore.js'
import api from './services/api.js'
import { sessionChannel } from './services/sessionChannel.js'
import './assets/main.css'
import 'primeicons/primeicons.css'

import PrimeVue from 'primevue/config';
import Aura from '@primeuix/themes/aura'

import Button from 'primevue/button'; // Example component
import Select from 'primevue/select'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea';
import Listbox from 'primevue/listbox';
import ConfirmDialog from 'primevue/confirmdialog'
import ConfirmationService from 'primevue/confirmationservice'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import FileUpload from 'primevue/fileupload'
import ProgressSpinner from 'primevue/progressspinner';
import Tooltip from 'primevue/tooltip';
import ToastService from 'primevue/toastservice';
import Toast from 'primevue/toast'
import Menubar from 'primevue/menubar';
import Popover from 'primevue/popover'
import { Card } from 'primevue'
import { Panel } from 'primevue'

const app = createApp(App)

const pinia = createPinia()
app.use(pinia)
installAuthGuard(router, useAuthStore(pinia), api, sessionChannel)
app.use(router)

app.use(PrimeVue, {
  theme: {
    preset: Aura,
    options: {
      darkModeSelector: 'system'
    }
  }
})
app.use(ConfirmationService)
app.use(ToastService);

app.component('Button', Button);
app.component('Select', Select);
app.component('InputText', InputText);
app.component('Textarea', Textarea);
app.component('Listbox', Listbox);
app.component('ConfirmDialog', ConfirmDialog)
app.component('Checkbox', Checkbox)
app.component('Dialog', Dialog)
app.component('FileUpload', FileUpload)
app.component('ProgressSpinner', ProgressSpinner)
app.component('Toast', Toast)
app.component('Menubar', Menubar)
app.component('Popover', Popover)
app.component('Card', Card)
app.component('Panel', Panel)

app.directive('tooltip', Tooltip);

app.mount('#app')
