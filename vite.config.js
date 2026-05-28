import { defineConfig } from 'vite'

export default defineConfig({
  base: '/perler-board/',
  build: {
    rollupOptions: {
      input: {
        main:   './index.html',
        import: './import.html',
      }
    }
  }
})
