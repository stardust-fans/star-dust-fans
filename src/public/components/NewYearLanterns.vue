<template>
  <div class="new-year-lanterns" aria-hidden="true">
    <!-- 共享渐变与灯笼图形：每个灯笼只复用一份，避免重复下载或放大 -->
    <svg class="new-year-lanterns__defs" width="0" height="0" focusable="false">
      <defs>
        <radialGradient id="sd-new-year-lantern-red" cx="36%" cy="27%" r="78%">
          <stop offset="0" stop-color="#ffb65d" />
          <stop offset="0.2" stop-color="#ff6d42" />
          <stop offset="0.53" stop-color="#da3030" />
          <stop offset="0.84" stop-color="#991725" />
          <stop offset="1" stop-color="#5c0b15" />
        </radialGradient>
        <linearGradient id="sd-new-year-lantern-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#ffedb7" />
          <stop offset="0.42" stop-color="#e9ba61" />
          <stop offset="1" stop-color="#9b5d25" />
        </linearGradient>
        <linearGradient id="sd-new-year-lantern-tassel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#ffd16d" />
          <stop offset="0.48" stop-color="#eda43d" />
          <stop offset="1" stop-color="#c07034" stop-opacity="0.78" />
        </linearGradient>
        <radialGradient id="sd-new-year-lantern-shine" cx="50%" cy="50%" r="50%">
          <stop offset="0" stop-color="#fff5d9" stop-opacity="0.62" />
          <stop offset="1" stop-color="#fff5d9" stop-opacity="0" />
        </radialGradient>
        <g id="sd-new-year-lantern-art">
          <path
            d="M50 0 C48 8 52 16 50 24"
            fill="none"
            stroke="#e9c77a"
            stroke-width="1.2"
            stroke-linecap="round"
            opacity="0.7"
          />
          <circle cx="50" cy="26.5" r="3.2" fill="none" stroke="#f5d78c" stroke-width="1.6" />

          <!-- 上灯盖 -->
          <rect x="33" y="29" width="34" height="10" rx="3" fill="url(#sd-new-year-lantern-gold)" />
          <rect x="38" y="31" width="24" height="2" rx="1" fill="#fff2c4" opacity="0.45" />

          <!-- 灯身：暖红渐变 + 金线灯骨 + 左上高光 -->
          <ellipse cx="50" cy="82" rx="42" ry="44" fill="url(#sd-new-year-lantern-red)" />
          <ellipse
            cx="50"
            cy="82"
            rx="42"
            ry="44"
            fill="none"
            stroke="#ffd789"
            stroke-width="1.2"
            opacity="0.4"
          />
          <ellipse
            cx="50"
            cy="82"
            rx="34"
            ry="37"
            fill="none"
            stroke="#7f1320"
            stroke-width="1"
            opacity="0.32"
          />
          <g fill="none" stroke="#ffd98e" stroke-linecap="round">
            <path d="M50 38 C34 57 34 105 50 126" stroke-width="1.3" opacity="0.28" />
            <path d="M50 38 C66 57 66 105 50 126" stroke-width="1.3" opacity="0.28" />
            <path d="M50 38 V126" stroke-width="1" opacity="0.24" />
            <path d="M32 43 C16 62 17 99 31 118" stroke-width="1" opacity="0.3" />
            <path d="M68 43 C84 62 83 99 69 118" stroke-width="1" opacity="0.3" />
          </g>
          <ellipse
            cx="35"
            cy="60"
            rx="11"
            ry="22"
            fill="url(#sd-new-year-lantern-shine)"
            transform="rotate(-24 35 60)"
            opacity="0.66"
          />
          <ellipse cx="50" cy="111" rx="27" ry="11" fill="#500912" opacity="0.25" />

          <!-- 下灯盖与流苏 -->
          <rect x="36" y="122" width="28" height="9" rx="3" fill="url(#sd-new-year-lantern-gold)" />
          <rect x="40" y="124" width="20" height="2" rx="1" fill="#fff2c4" opacity="0.4" />
          <circle cx="50" cy="136" r="3.5" fill="#f2c86e" />
          <rect x="46" y="139" width="8" height="5" rx="2" fill="url(#sd-new-year-lantern-gold)" />
          <path
            d="M44 144 C40 156 39 176 36 190 C42 184 46 189 50 193 C54 189 58 184 64 190 C61 176 60 156 56 144 Z"
            fill="url(#sd-new-year-lantern-tassel)"
          />
          <g fill="none" stroke="#ffe6a3" stroke-width="1" stroke-linecap="round" opacity="0.35">
            <path d="M46 147 C43 160 43 176 41 185" />
            <path d="M50 147 V189" />
            <path d="M54 147 C57 160 57 176 59 185" />
          </g>
        </g>
      </defs>
    </svg>

    <div
      v-for="lantern in lanterns"
      :key="lantern.id"
      class="new-year-lantern"
      :class="`new-year-lantern--${lantern.id}`"
    >
      <span class="new-year-lantern__halo"></span>
      <svg class="new-year-lantern__art" viewBox="0 0 100 200" focusable="false">
        <use href="#sd-new-year-lantern-art" />
        <text x="50" y="83" text-anchor="middle" dominant-baseline="central" class="new-year-lantern__char">
          {{ lantern.char }}
        </text>
      </svg>
    </div>

    <span
      v-for="spark in sparkles"
      :key="spark.id"
      class="new-year-sparkle"
      :class="`new-year-sparkle--${spark.id}`"
      :style="{ '--sparkle-delay': spark.delay }"
    >✦</span>
  </div>
</template>

<script setup>
// 左右各一大一小；大字“福”、小字“春”。纯装饰，不进入无障碍树，也不拦截鼠标事件。
const lanterns = [
  { id: 'left-large', char: '福' },
  { id: 'left-small', char: '春' },
  { id: 'right-small', char: '春' },
  { id: 'right-large', char: '福' },
];

const sparkles = [
  { id: 'left-1', delay: '0s' },
  { id: 'left-2', delay: '-1.8s' },
  { id: 'right-1', delay: '-0.9s' },
  { id: 'right-2', delay: '-2.4s' },
];
</script>

<style scoped>
.new-year-lanterns {
  position: fixed;
  inset: 0;
  z-index: 960;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.new-year-lanterns__defs {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
}

.new-year-lantern {
  --ny-w: 92px;
  --ny-top: 46px;
  --ny-sway: 5.2s;
  --ny-delay: 0s;
  position: absolute;
  top: var(--ny-top);
  width: var(--ny-w);
  transform-origin: 50% 0;
  animation: sd-ny-sway var(--ny-sway) ease-in-out var(--ny-delay) infinite alternate;
  filter: drop-shadow(0 9px 12px rgba(72, 5, 16, 0.38));
  will-change: transform;
}

.new-year-lantern__art {
  position: relative;
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.new-year-lantern__char {
  font-family: "STKaiti", "KaiTi", "Noto Serif SC", "Songti SC", serif;
  font-size: 34px;
  font-weight: 700;
  fill: #ffe5a2;
  stroke: rgba(105, 11, 19, 0.32);
  stroke-width: 0.7px;
  paint-order: stroke;
  letter-spacing: 0;
}

.new-year-lantern__halo {
  position: absolute;
  top: 41%;
  left: 50%;
  width: 190%;
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 112, 69, 0.19), rgba(255, 112, 69, 0) 66%);
  animation: sd-ny-glow 5.2s ease-in-out infinite alternate;
}

.new-year-lantern--left-large {
  left: max(8px, calc((100vw - 1200px) / 2 - 92px));
  --ny-sway: 5.8s;
  --ny-delay: -1.9s;
}

.new-year-lantern--left-small {
  left: calc((100vw - 1200px) / 2 + 12px);
  --ny-w: 56px;
  --ny-top: 40px;
  --ny-sway: 4.6s;
  --ny-delay: -0.8s;
}

.new-year-lantern--right-large {
  right: max(8px, calc((100vw - 1200px) / 2 - 92px));
  --ny-sway: 6.4s;
  --ny-delay: -3.3s;
}

.new-year-lantern--right-small {
  right: calc((100vw - 1200px) / 2 + 12px);
  --ny-w: 56px;
  --ny-top: 40px;
  --ny-sway: 5.1s;
  --ny-delay: -2.2s;
}

.new-year-sparkle {
  position: absolute;
  top: 110px;
  color: #f7d78c;
  font-size: 11px;
  line-height: 1;
  opacity: 0;
  text-shadow: 0 0 9px rgba(247, 215, 140, 0.7);
  animation: sd-ny-twinkle 3.6s ease-in-out var(--sparkle-delay, 0s) infinite;
}

.new-year-sparkle--left-1 {
  left: max(118px, calc((100vw - 1200px) / 2 + 104px));
  top: 146px;
}

.new-year-sparkle--left-2 {
  left: max(76px, calc((100vw - 1200px) / 2 + 4px));
  top: 206px;
  font-size: 7px;
}

.new-year-sparkle--right-1 {
  right: max(118px, calc((100vw - 1200px) / 2 + 104px));
  top: 146px;
}

.new-year-sparkle--right-2 {
  right: max(76px, calc((100vw - 1200px) / 2 + 4px));
  top: 206px;
  font-size: 7px;
}

@keyframes sd-ny-sway {
  from {
    transform: rotate(-2.6deg);
  }
  to {
    transform: rotate(2.6deg);
  }
}

@keyframes sd-ny-glow {
  from {
    opacity: 0.72;
  }
  to {
    opacity: 1;
  }
}

@keyframes sd-ny-twinkle {
  0%,
  100% {
    opacity: 0;
    transform: scale(0.6) rotate(0deg);
  }
  45% {
    opacity: 0.9;
    transform: scale(1) rotate(18deg);
  }
  60% {
    opacity: 0.55;
    transform: scale(0.8) rotate(28deg);
  }
}

/* 中屏：只留下贴边的大灯笼，避免挡住正文与页头。 */
@media (max-width: 1379px) {
  .new-year-lantern--left-small,
  .new-year-lantern--right-small,
  .new-year-sparkle {
    display: none;
  }
}

@media (max-width: 1243px) {
  .new-year-lantern--left-large,
  .new-year-lantern--right-large {
    --ny-w: 68px;
  }
}

@media (max-width: 900px) {
  .new-year-lantern--left-large,
  .new-year-lantern--right-large {
    --ny-w: 52px;
    --ny-top: 45px;
  }
}

@media (max-width: 480px) {
  .new-year-lantern--left-large {
    left: 2px;
  }

  .new-year-lantern--right-large {
    right: 2px;
  }

  .new-year-lantern--left-large,
  .new-year-lantern--right-large {
    --ny-w: 46px;
    --ny-top: 43px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .new-year-lantern,
  .new-year-lantern__halo,
  .new-year-sparkle {
    animation: none;
  }

  .new-year-sparkle {
    opacity: 0.65;
  }
}
</style>
