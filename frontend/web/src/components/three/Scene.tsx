"use client";

/*
 * The actual WebGL content -- only ever reached through AbstractBackground.tsx,
 * which dynamic-imports this module with `ssr: false` and gates it behind a
 * real WebGL-support check and `prefers-reduced-motion`. Kept in its own file
 * so `three`/`@react-three/fiber`/`@react-three/drei` (a real amount of code)
 * are never in the bundle for a route that hasn't decided to show this yet,
 * and never touch the server-rendered/prerendered HTML at all.
 */
import { useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, MeshDistortMaterial } from "@react-three/drei";
import type { Mesh } from "three";

interface BlobProps {
  position: [number, number, number];
  scale: number;
  color: string;
  speed: number;
  distort: number;
}

function Blob({ position, scale, color, speed, distort }: BlobProps) {
  const ref = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (!ref.current) return;
    ref.current.rotation.x += delta * 0.05 * speed;
    ref.current.rotation.y += delta * 0.08 * speed;
  });

  return (
    <Float speed={speed} rotationIntensity={0.4} floatIntensity={1.2}>
      <mesh ref={ref} position={position} scale={scale}>
        <icosahedronGeometry args={[1, 12]} />
        <MeshDistortMaterial
          color={color}
          roughness={0.15}
          metalness={0.6}
          distort={distort}
          speed={1.4}
          transparent
          opacity={0.85}
        />
      </mesh>
    </Float>
  );
}

/*
 * Abstract, deliberately not literal -- three softly distorting, slowly
 * drifting forms in the brand's own sky/indigo/violet range, lit to feel
 * glassy rather than plastic. Kept to three shapes and modest geometry
 * detail (icosahedron subdivision 12, not 32+) on purpose: this renders on
 * every authenticated screen, so its frame cost has to stay cheap next to
 * the actual work (uploads, polling) happening in the same tab.
 */
export default function Scene() {
  return (
    <Canvas
      camera={{ position: [0, 0, 6], fov: 45 }}
      dpr={[1, 1.5]}
      gl={{ antialias: true, alpha: true }}
      className="!absolute inset-0"
    >
      <ambientLight intensity={0.5} />
      <pointLight position={[5, 5, 5]} intensity={40} color="#38bdf8" />
      <pointLight position={[-5, -3, -2]} intensity={25} color="#6366f1" />
      <fog attach="fog" args={["#020617", 4, 11]} />

      <Blob position={[-2.4, 0.8, -1]} scale={1.6} color="#38bdf8" speed={0.8} distort={0.35} />
      <Blob position={[2.6, -0.6, -2]} scale={2.1} color="#6366f1" speed={0.55} distort={0.45} />
      <Blob position={[0.4, 1.6, -3.5]} scale={1.1} color="#a855f7" speed={1.1} distort={0.3} />
    </Canvas>
  );
}
