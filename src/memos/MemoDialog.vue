<script setup lang="ts">
import {
  AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogOverlay,
  AlertDialogPortal, AlertDialogRoot, AlertDialogTitle,
} from 'reka-ui'
import './memos.css'

defineProps<{
  open: boolean
  title: string
  description: string
  confirmLabel: string
  busy: boolean
  danger?: boolean
  disabled?: boolean
  returnFocus?: HTMLElement | null
}>()
defineEmits<{ close: []; confirm: [] }>()
</script>

<template>
  <AlertDialogRoot :open="open" @update:open="value => { if (!value && !busy) $emit('close') }">
    <AlertDialogPortal>
      <AlertDialogOverlay class="memo-dialog-overlay" />
      <AlertDialogContent class="memo-dialog" @escape-key-down="event => { if (busy) event.preventDefault() }"
        @close-auto-focus="event => { if (returnFocus?.isConnected) { event.preventDefault(); returnFocus.focus() } }">
        <AlertDialogTitle>{{ title }}</AlertDialogTitle>
        <AlertDialogDescription>{{ description }}</AlertDialogDescription>
        <slot />
        <div class="memo-actions">
          <AlertDialogCancel class="memo-button" :disabled="busy">取消</AlertDialogCancel>
          <button type="button" class="memo-button memo-button-primary" :class="{ 'memo-button-danger': danger }"
            :disabled="busy || disabled" @click="$emit('confirm')">{{ confirmLabel }}</button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
