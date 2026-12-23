<template>
  <section class="achievements" aria-labelledby="achievements-title">
    <header class="achievements-header">
      <div class="achievements-heading">
        <p class="achievements-kicker">{{ copy.kicker }}</p>
        <div class="achievements-title-row">
          <h2 id="achievements-title" class="achievements-title">{{ copy.title }}</h2>
          <span
            v-if="preview"
            class="achievements-preview"
            :title="copy.previewHint"
            >{{ copy.previewLabel }}</span
          >
        </div>
        <p class="achievements-subtitle">{{ copy.subtitle }}</p>
      </div>
      <div class="achievements-summary" aria-live="polite">
        <span class="achievements-summary-star" aria-hidden="true">✦</span>
        <span class="achievements-summary-label">已点亮</span>
        <strong class="achievements-summary-count">{{ earnedCount }}</strong>
        <span class="achievements-summary-total">/ {{ badges.length }}</span>
      </div>
    </header>

    <ul class="achievements-grid">
      <li
        v-for="badge in badges"
        :key="badge.id"
        class="achievement-card"
        :class="[`tier-${badge.tier}`, { 'is-earned': badge.earned }]"
      >
        <div class="achievement-medal" aria-hidden="true">
          <AchievementIcon :name="badge.icon" />
        </div>
        <div class="achievement-body">
          <div class="achievement-meta">
            <span class="achievement-category">{{ badge.categoryLabel }}</span>
            <span
              class="achievement-stars"
              role="img"
              :aria-label="badge.tierLabel"
            >
              <span v-for="n in badge.tier" :key="n" aria-hidden="true">★</span>
            </span>
          </div>
          <h3 class="achievement-name">{{ badge.name }}</h3>
          <p class="achievement-desc">{{ badge.description }}</p>
          <div class="achievement-progress">
            <span class="achievement-progress-detail">{{
              badge.earned ? "已达成" : badge.progressDetail
            }}</span>
            <span v-if="badge.earned" class="achievement-check" aria-hidden="true"
              >✓</span
            >
          </div>
          <div
            v-if="!badge.earned"
            class="achievement-progress-track"
            aria-hidden="true"
          >
            <span :style="{ width: `${badge.percent}%` }"></span>
          </div>
        </div>
      </li>
    </ul>

    <p class="achievements-note">{{ copy.note }}</p>
  </section>
</template>

<script setup>
import { computed } from "vue";
import AchievementIcon from "./AchievementIcon.vue";
import { useSite } from "../composables/useSite.js";
import { siteCopy } from "../../shared/sites.js";
import {
  evaluateAchievements,
  resolveAchievementCopy,
} from "../../shared/achievements.js";

const props = defineProps({
  stats: { type: Object, default: () => ({}) },
  preview: { type: Boolean, default: false },
});

const { site } = useSite();

const copy = computed(() => {
  const currentSite = site.value || {};
  const siteAchievements = siteCopy(currentSite.key).achievements || {};
  return resolveAchievementCopy(siteAchievements, currentSite.name || "星尘");
});

const badges = computed(() =>
  evaluateAchievements(props.stats || {}, copy.value),
);
const earnedCount = computed(
  () => badges.value.filter((badge) => badge.earned).length,
);
</script>

<style scoped>
.achievements {
  margin-bottom: 36px;
}

.achievements-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.achievements-heading {
  min-width: 0;
}

.achievements-kicker {
  font-family: var(--font-mono);
  font-size: 0.66rem;
  font-weight: 500;
  letter-spacing: 0.18em;
  color: var(--gold-soft);
}

.achievements-title-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
}

.achievements-title {
  font-family: var(--font-display);
  font-size: 1.7rem;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink);
}

.achievements-preview {
  padding: 2px 8px;
  border: 1px solid var(--gold-soft);
  border-radius: 999px;
  background: color-mix(in srgb, var(--gold) 8%, transparent);
  color: var(--gold);
  font-family: var(--font-mono);
  font-size: 0.64rem;
  letter-spacing: 0.08em;
  line-height: 1.5;
}

.achievements-subtitle {
  margin-top: 5px;
  color: var(--ink-muted);
  font-size: 0.84rem;
}

.achievements-summary {
  display: inline-flex;
  align-items: baseline;
  flex: 0 0 auto;
  gap: 6px;
  padding: 7px 13px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper-raised);
  color: var(--ink-muted);
  font-size: 0.76rem;
  white-space: nowrap;
}

.achievements-summary-star {
  color: var(--gold);
  font-size: 0.72rem;
}

.achievements-summary-count {
  color: var(--ink);
  font-family: var(--font-display);
  font-size: 1.2rem;
  font-weight: 600;
  line-height: 1;
}

.achievements-summary-total {
  color: var(--ink-faint);
  font-family: var(--font-mono);
  font-size: 0.72rem;
}

.achievements-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.achievement-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  padding: 14px;
  background: var(--paper-raised);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  transition: border-color 0.18s var(--ease), background 0.18s var(--ease);
}

.achievement-card.is-earned {
  border-color: color-mix(in srgb, var(--gold) 34%, var(--line));
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--gold) 4%, var(--paper-raised)),
    var(--paper-raised)
  );
}

.achievement-medal {
  display: grid;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--paper);
  color: var(--ink-muted);
  transition: border-color 0.18s var(--ease), color 0.18s var(--ease),
    background 0.18s var(--ease);
}

.achievement-medal svg {
  width: 23px;
  height: 23px;
}

.achievement-card.is-earned .achievement-medal {
  border-color: color-mix(in srgb, var(--gold) 56%, transparent);
  background: radial-gradient(
    circle at 32% 28%,
    color-mix(in srgb, var(--gold) 20%, transparent),
    var(--paper) 74%
  );
  color: var(--gold);
  box-shadow: inset 0 0 0 1px
      color-mix(in srgb, var(--gold) 14%, transparent),
    0 0 18px color-mix(in srgb, var(--gold) 8%, transparent);
}

.achievement-body {
  flex: 1;
  min-width: 0;
}

.achievement-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.achievement-category {
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: 0.65rem;
  letter-spacing: 0.08em;
}

.achievement-card.is-earned .achievement-category {
  color: var(--gold-soft);
}

.achievement-stars {
  flex: 0 0 auto;
  color: var(--ink-faint);
  font-size: 0.65rem;
  letter-spacing: 0.12em;
  line-height: 1;
}

.achievement-card.is-earned .achievement-stars {
  color: var(--gold);
}

.achievement-name {
  margin-top: 3px;
  color: var(--ink-soft);
  font-family: var(--font-body);
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.4;
}

.achievement-card.is-earned .achievement-name {
  color: var(--ink);
}

.achievement-desc {
  margin-top: 3px;
  color: var(--ink-muted);
  font-size: 0.77rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.achievement-progress {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 9px;
}

.achievement-progress-detail {
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: 0.67rem;
  line-height: 1.4;
}

.achievement-card.is-earned .achievement-progress-detail {
  color: var(--gold-soft);
}

.achievement-check {
  color: var(--gold);
  font-size: 0.78rem;
  line-height: 1;
}

.achievement-progress-track {
  height: 2px;
  margin-top: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--line);
}

.achievement-progress-track span {
  display: block;
  height: 100%;
  min-width: 0;
  border-radius: inherit;
  background: var(--cobalt);
  transition: width 0.25s var(--ease);
}

.achievements-note {
  margin-top: 12px;
  color: var(--ink-muted);
  font-size: 0.74rem;
  line-height: 1.65;
}

@media (max-width: 640px) {
  .achievements-header {
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 10px;
  }

  .achievements-heading {
    flex: 1 1 100%;
  }

  .achievements-summary {
    padding: 6px 12px;
  }

  .achievements-title {
    font-size: 1.5rem;
  }
}
</style>
