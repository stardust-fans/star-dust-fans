<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'stardust'">
      <path d="M12 2.8c.7 5.3 3.9 8.5 9.2 9.2-5.3.7-8.5 3.9-9.2 9.2-.7-5.3-3.9-8.5-9.2-9.2 5.3-.7 8.5-3.9 9.2-9.2Z" />
      <circle cx="19.3" cy="5" r=".9" fill="currentColor" stroke="none" />
    </template>

    <template v-else-if="name === 'week'">
      <rect x="3.8" y="5.3" width="16.4" height="14.7" rx="2.4" />
      <path d="M8 3.2v4.2M16 3.2v4.2M3.8 10h16.4" />
      <path d="M10 13.3h3.7l-2.1 4.6" />
    </template>

    <template v-else-if="name === 'month'">
      <path d="M20.2 14.8A8.7 8.7 0 0 1 9.2 3.8a7.1 7.1 0 1 0 11 11Z" />
      <circle cx="18.2" cy="5" r=".8" fill="currentColor" stroke="none" />
    </template>

    <template v-else-if="name === 'year'">
      <circle cx="12" cy="12" r="4" />
      <ellipse cx="12" cy="12" rx="9.3" ry="3.7" transform="rotate(-23 12 12)" />
      <circle cx="19.5" cy="6" r=".8" fill="currentColor" stroke="none" />
    </template>

    <template v-else-if="name === 'profile'">
      <circle cx="12" cy="8.3" r="3.1" />
      <path d="M5.2 20c.6-3.4 3.1-5.3 6.8-5.3s6.2 1.9 6.8 5.3" />
    </template>

    <template v-else-if="name === 'seed'">
      <path d="M12 20v-7.2" />
      <path d="M12 12.8c-4.2 0-6.4-2.2-6.4-6.4 4.2 0 6.4 2.2 6.4 6.4Z" />
      <path d="M12 12.8c4.2 0 6.4-2.2 6.4-6.4-4.2 0-6.4 2.2-6.4 6.4Z" />
      <path d="M8.5 20h7" />
    </template>

    <template v-else-if="name === 'brush'">
      <path d="M14.7 4.3 19.7 9.3 8.6 20.4 4 21l.6-4.6L14.7 4.3Z" />
      <path d="m12.8 6.2 5 5" />
      <path d="m6.6 14.7 3.2 3.2" />
    </template>

    <template v-else-if="name === 'sparkles'">
      <path d="M10 3.5c.5 3.6 2.1 5.2 5.7 5.7-3.6.5-5.2 2.1-5.7 5.7-.5-3.6-2.1-5.2-5.7-5.7 3.6-.5 5.2-2.1 5.7-5.7Z" />
      <path d="M17.7 13.7c.3 1.9 1.2 2.8 3.1 3.1-1.9.3-2.8 1.2-3.1 3.1-.3-1.9-1.2-2.8-3.1-3.1 1.9-.3 2.8-1.2 3.1-3.1Z" />
    </template>

    <template v-else-if="name === 'store'">
      <path d="M4 9.4 5.6 4.5h12.8L20 9.4" />
      <path d="M5 9.4V19h14V9.4" />
      <path d="M9 19v-5h6v5" />
      <path d="M4 9.4c1.7 1.2 3.5 1.2 5.3 0 1.8 1.2 3.6 1.2 5.4 0 1.7 1.2 3.5 1.2 5.3 0" />
    </template>

    <template v-else-if="name === 'bag'">
      <path d="M6 8.5h12l1 11.5H5L6 8.5Z" />
      <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
    </template>

    <template v-else-if="name === 'award'">
      <circle cx="12" cy="9" r="5" />
      <path d="m9 13.5-1 6.1 4-2.1 4 2.1-1-6.1" />
      <path d="M12 6.2c.3 1.5 1.2 2.4 2.7 2.7-1.5.3-2.4 1.2-2.7 2.7-.3-1.5-1.2-2.4-2.7-2.7 1.5-.3 2.4-1.2 2.7-2.7Z" />
    </template>

    <template v-else-if="name === 'dual'">
      <circle cx="9" cy="12" r="5" />
      <circle cx="15" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </template>
  </svg>
</template>

<script setup>
defineProps({
  name: { type: String, required: true },
});
</script>
