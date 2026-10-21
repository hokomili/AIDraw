import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const configurationDirectory = fileURLToPath(new URL('.', import.meta.url));
const receiptTemporary = process.env.AIDRAW_RECEIPT_TEMPORARY;

export default defineConfig({
  cacheDir: receiptTemporary,
  resolve: {
    alias: {
      '@aidraw/core': resolve(configurationDirectory, 'packages/core/src/index.ts'),
      '@common': resolve(configurationDirectory, 'src/common'),
      '@main': resolve(configurationDirectory, 'src/main'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    env: {
      AIDRAW_NUDGE_SUBJECT: process.env.AIDRAW_NUDGE_SUBJECT ?? 'final',
      AIDRAW_VECTOR_TARGET_SUBJECT: process.env.AIDRAW_VECTOR_TARGET_SUBJECT ?? 'final',
      AIDRAW_SIGNED_LINE_SUBJECT: process.env.AIDRAW_SIGNED_LINE_SUBJECT ?? 'final',
      AIDRAW_ILLUSTRATION_SHAPE_SUBJECT: process.env.AIDRAW_ILLUSTRATION_SHAPE_SUBJECT ?? 'final',
      AIDRAW_ILLUSTRATION_PATH_SUBJECT: process.env.AIDRAW_ILLUSTRATION_PATH_SUBJECT ?? 'final',
      AIDRAW_TEXT_CREATION_SUBJECT: process.env.AIDRAW_TEXT_CREATION_SUBJECT ?? 'final',
      AIDRAW_TEXT_OPEN_SUBJECT: process.env.AIDRAW_TEXT_OPEN_SUBJECT ?? 'final',
      AIDRAW_SCENE_SELECTION_SUBJECT: process.env.AIDRAW_SCENE_SELECTION_SUBJECT ?? 'final',
      AIDRAW_LASSO_SCENE_SUBJECT: process.env.AIDRAW_LASSO_SCENE_SUBJECT ?? 'final',
      AIDRAW_LASSO_OPEN_SUBJECT: process.env.AIDRAW_LASSO_OPEN_SUBJECT ?? 'final',
      AIDRAW_TEXT_SCENE_SUBJECT: process.env.AIDRAW_TEXT_SCENE_SUBJECT ?? 'final',
      AIDRAW_NODE_SCENE_SUBJECT: process.env.AIDRAW_NODE_SCENE_SUBJECT ?? 'final',
      AIDRAW_NODE_WORLD_SUBJECT: process.env.AIDRAW_NODE_WORLD_SUBJECT ?? 'final',
      AIDRAW_SELECTION_TRANSFORM_SUBJECT: process.env.AIDRAW_SELECTION_TRANSFORM_SUBJECT ?? 'final',
      AIDRAW_HIT_WORLD_SUBJECT: process.env.AIDRAW_HIT_WORLD_SUBJECT ?? 'final',
      AIDRAW_GRADIENT_WORLD_SUBJECT: process.env.AIDRAW_GRADIENT_WORLD_SUBJECT ?? 'final',
      AIDRAW_SCENE_HIT_ORDER_SUBJECT: process.env.AIDRAW_SCENE_HIT_ORDER_SUBJECT ?? 'final',
      AIDRAW_CROP_SOURCE_SUBJECT: process.env.AIDRAW_CROP_SOURCE_SUBJECT ?? 'final',
      AIDRAW_CROP_STATIC_WORLD_SUBJECT: process.env.AIDRAW_CROP_STATIC_WORLD_SUBJECT ?? 'final',
      AIDRAW_REVEAL_AFFINE_SUBJECT: process.env.AIDRAW_REVEAL_AFFINE_SUBJECT ?? 'final',
      AIDRAW_REVEAL_WORLD_SUBJECT: process.env.AIDRAW_REVEAL_WORLD_SUBJECT ?? 'final',
      AIDRAW_CROP_IDLE_WORLD_SUBJECT: process.env.AIDRAW_CROP_IDLE_WORLD_SUBJECT ?? 'final',
      AIDRAW_MULTI_DRAG_SELECTION_SUBJECT: process.env.AIDRAW_MULTI_DRAG_SELECTION_SUBJECT ?? 'final',
      AIDRAW_GROUP_TRANSFORM_SUBJECT: process.env.AIDRAW_GROUP_TRANSFORM_SUBJECT ?? 'final',
      AIDRAW_PIXEL_CANVAS_KEYBOARD_SUBJECT: process.env.AIDRAW_PIXEL_CANVAS_KEYBOARD_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_CANVAS_NUDGE_SUBJECT: process.env.AIDRAW_MAP_OBJECT_CANVAS_NUDGE_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_SELECTION_SUBJECT: process.env.AIDRAW_MAP_OBJECT_SELECTION_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_ROW_PRESENTATION_SUBJECT: process.env.AIDRAW_MAP_OBJECT_ROW_PRESENTATION_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_CANVAS_DELETE_SUBJECT: process.env.AIDRAW_MAP_OBJECT_CANVAS_DELETE_SUBJECT ?? 'final',
      AIDRAW_SHAPE_EDITOR_CANCELLATION_SUBJECT: process.env.AIDRAW_SHAPE_EDITOR_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_STATIONARY_SUBJECT: process.env.AIDRAW_MAP_OBJECT_STATIONARY_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_POINT_HANDLES_SUBJECT: process.env.AIDRAW_MAP_OBJECT_POINT_HANDLES_SUBJECT ?? 'final',
      AIDRAW_MAP_OBJECT_RESIZE_HANDLES_SUBJECT: process.env.AIDRAW_MAP_OBJECT_RESIZE_HANDLES_SUBJECT ?? 'final',
      AIDRAW_PIXEL_POINTER_ENTRY_SUBJECT: process.env.AIDRAW_PIXEL_POINTER_ENTRY_SUBJECT ?? 'final',
      AIDRAW_FRAME_ACTION_CANCELLATION_SUBJECT: process.env.AIDRAW_FRAME_ACTION_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_TIMELINE_NAVIGATION_CANCELLATION_SUBJECT: process.env.AIDRAW_TIMELINE_NAVIGATION_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_SPRITE_PANEL_TOGGLE_SUBJECT: process.env.AIDRAW_SPRITE_PANEL_TOGGLE_SUBJECT ?? 'final',
      AIDRAW_CANVAS_TOOLBAR_CANCELLATION_SUBJECT: process.env.AIDRAW_CANVAS_TOOLBAR_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_SPRITE_PREVIEW_CANCELLATION_SUBJECT: process.env.AIDRAW_SPRITE_PREVIEW_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_OWNED_CANVAS_CHOICE_CANCELLATION_SUBJECT: process.env.AIDRAW_OWNED_CANVAS_CHOICE_CANCELLATION_SUBJECT ?? 'final',
      AIDRAW_TAG_DRAFT_FIELD_CANCELLATION_SUBJECT: process.env.AIDRAW_TAG_DRAFT_FIELD_CANCELLATION_SUBJECT ?? 'final',
    },
    ...(receiptTemporary ? {
      cache: false as const,
      experimental: { fsModuleCache: false },
      maxWorkers: 1,
    } : {}),
    coverage: {
      reporter: ['text', 'html'],
    },
  },
});
