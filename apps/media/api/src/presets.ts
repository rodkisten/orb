export const mediaPresets = {
  "favicon": {
    "width": 64,
    "height": 64,
    "quality": 85,
    "format": "webp",
    "fit": "contain"
  },
  "thumbnail": {
    "width": 320,
    "height": 180,
    "quality": 75,
    "format": "webp",
    "fit": "cover"
  },
  "preview": {
    "width": 640,
    "height": 640,
    "quality": 80,
    "format": "webp",
    "fit": "contain"
  },
  "cover": {
    "width": 1024,
    "height": 1024,
    "quality": 85,
    "format": "webp",
    "fit": "cover"
  },
  "backdrop": {
    "width": 1280,
    "height": 720,
    "quality": 80,
    "format": "webp",
    "fit": "cover"
  },
  "blur": {
    "width": 64,
    "height": 64,
    "quality": 55,
    "format": "webp",
    "fit": "cover"
  },
  "placeholder": {
    "width": 16,
    "height": 16,
    "quality": 40,
    "format": "webp",
    "fit": "contain"
  }
} as const;
