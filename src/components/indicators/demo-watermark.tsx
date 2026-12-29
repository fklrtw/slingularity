import { Text } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';
import type { Group, PerspectiveCamera } from 'three';
import { APP_FONT_URL } from '../../app.config';
import { CAMERA_FOV } from '../../camera.config';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';
import { TEXT_HUD_DEMO } from '../../text.config';
import {
  DEMO_WATERMARK_BASE_TEXT_WIDTH,
  DEMO_WATERMARK_OPACITY,
  DEMO_WATERMARK_RENDER_ORDER,
  DEMO_WATERMARK_SCREEN_WIDTH_RATIO,
  DEMO_WATERMARK_SLANT_RADIANS,
  DEMO_WATERMARK_Z_DEPTH,
} from './demo-watermark.config';

/**
 * Renders a centered, slightly slanted "DEMO" watermark behind the solar system
 *
 * Positioned between the solar system (z = 0) and the background stars, and scaled
 * dynamically each frame to span roughly one quarter of the viewport width.
 * Stays mounted so ShaderWarmup compiles its text shader upfront.
 */
export function DemoWatermark() {
  const groupRef = useRef<Group>(null);
  const { camera } = useThree();
  const { demoTrajectoryLine } = useThemeColors();

  useFrame(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }

    const demoPlayerEnabled = useGameStore.getState().settings.demoPlayer.enabled;
    group.visible = demoPlayerEnabled;
    if (!demoPlayerEnabled) {
      return;
    }

    // center watermark behind the camera view plane and match camera roll with a subtle slant
    group.position.set(camera.position.x, camera.position.y, DEMO_WATERMARK_Z_DEPTH);
    group.quaternion.copy(camera.quaternion);
    group.rotateZ(DEMO_WATERMARK_SLANT_RADIANS);

    // scale text to span roughly one quarter of the visible width at the watermark depth
    const distanceFromCamera = Math.max(1, camera.position.z - DEMO_WATERMARK_Z_DEPTH);
    const perspectiveCamera = camera as PerspectiveCamera;
    const fovRadians = ((perspectiveCamera.fov || CAMERA_FOV) * Math.PI) / 180;
    const aspect = perspectiveCamera.aspect || 1;
    const visibleWidth = 2 * distanceFromCamera * Math.tan(fovRadians / 2) * aspect;
    const targetScale =
      (visibleWidth * DEMO_WATERMARK_SCREEN_WIDTH_RATIO) / DEMO_WATERMARK_BASE_TEXT_WIDTH;
    group.scale.set(targetScale, targetScale, 1);
  });

  return (
    <group ref={groupRef} visible={false}>
      <Text
        font={APP_FONT_URL}
        fontSize={1}
        color={demoTrajectoryLine}
        fillOpacity={DEMO_WATERMARK_OPACITY}
        anchorX="center"
        anchorY="middle"
        material-depthWrite={false}
        renderOrder={DEMO_WATERMARK_RENDER_ORDER}
      >
        {TEXT_HUD_DEMO.toUpperCase()}
      </Text>
    </group>
  );
}
