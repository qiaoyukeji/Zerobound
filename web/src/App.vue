<template>
  <TitleBar v-if="desktopShell" />
  <router-view v-slot="{ Component }">
    <transition name="fade-slide" mode="out-in">
      <component :is="Component" />
    </transition>
  </router-view>
</template>

<script setup>
import TitleBar from './components/TitleBar.vue';
import { isDesktopShell as desktopShell } from './desktop';
</script>
