import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DeviceGenerationResult } from '@emdgen/core';
import { Box, Eye, Grid3X3, Pause, Play, RotateCcw, Scissors, Waves } from 'lucide-react';

interface Viewport3DProps {
  result: DeviceGenerationResult;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({ result }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const assemblyGroupRef = useRef<THREE.Group | null>(null);
  const wireGroupRef = useRef<THREE.Group | null>(null);
  const machineEnvelopeGroupRef = useRef<THREE.Group | null>(null);
  const clipPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, -1, 0), 0));

  const [cutaway, setCutaway] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showWirePath, setShowWirePath] = useState(true);
  const [showRotor, setShowRotor] = useState(true);
  const [showMachineBounds, setShowMachineBounds] = useState(true);
  const [windProgress, setWindProgress] = useState(100);
  const [isPlaying, setIsPlaying] = useState(false);

  // Initialize Three.js renderer, scene, camera, lights
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c1118');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      2000
    );
    camera.position.set(78, 56, 78);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 15;
    controls.maxDistance = 500;
    controlsRef.current = controls;

    // Studio lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(80, 120, 70);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-90, 40, -80);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xf59e0b, 0.35);
    fillLight.position.set(40, -60, -50);
    scene.add(fillLight);

    // Subtle CAD floor grid
    const grid = new THREE.GridHelper(180, 18, 0x263447, 0x17202e);
    grid.position.y = -36;
    scene.add(grid);

    const axes = new THREE.AxesHelper(18);
    axes.position.set(-48, -35.8, -48);
    scene.add(axes);

    // Rotate device so its Z symmetry axis lies horizontally along X in the viewport (like a coil winder lathe!)
    const rootGroup = new THREE.Group();
    rootGroup.rotation.y = Math.PI / 2;
    scene.add(rootGroup);

    const assemblyGroup = new THREE.Group();
    const wireGroup = new THREE.Group();
    const machineEnvelopeGroup = new THREE.Group();
    rootGroup.add(assemblyGroup);
    rootGroup.add(wireGroup);
    rootGroup.add(machineEnvelopeGroup);
    assemblyGroupRef.current = assemblyGroup;
    wireGroupRef.current = wireGroup;
    machineEnvelopeGroupRef.current = machineEnvelopeGroup;

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  // Winding progress animation playback
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setWindProgress((prev) => {
        const next = prev + dt * 22;
        if (next >= 100) {
          setIsPlaying(false);
          return 100;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Rebuild meshes & wire path whenever design result or display toggles change
  useEffect(() => {
    const assemblyGroup = assemblyGroupRef.current;
    const wireGroup = wireGroupRef.current;
    if (!assemblyGroup || !wireGroup) return;

    // Clear previous meshes cleanly
    while (assemblyGroup.children.length > 0) {
      const child = assemblyGroup.children.pop() as THREE.Mesh;
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material?.dispose();
      }
    }

    while (wireGroup.children.length > 0) {
      const child = wireGroup.children.pop() as THREE.Line;
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material?.dispose();
      }
    }

    const activeClipPlanes = cutaway ? [clipPlaneRef.current] : [];

    for (const part of result.assembly.parts) {
      if (part.role === 'winding' && !showEnvelope) continue;
      if (part.role === 'rotor' && !showRotor) continue;

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
      geom.setIndex(part.indices);
      geom.computeVertexNormals();

      const isWinding = part.role === 'winding';
      const opacity = isWinding && showWirePath ? 0.38 : (part.opacity ?? 1);

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(part.color),
        metalness: part.metalness ?? 0.3,
        roughness: part.roughness ?? 0.5,
        transparent: opacity < 0.99,
        opacity,
        wireframe,
        side: cutaway ? THREE.DoubleSide : THREE.FrontSide,
        clippingPlanes: activeClipPlanes,
        clipShadows: true,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.id;
      assemblyGroup.add(mesh);
    }

    // Build helical wire path preview sliced by windProgress
    if (showWirePath && result.assembly.wirePath && result.assembly.wirePath.length > 0) {
      const segments = result.assembly.wirePath;
      const totalPts = segments.reduce((acc, s) => acc + s.points.length, 0);
      const targetPts = Math.max(2, Math.round((windProgress / 100) * totalPts));
      let consumed = 0;

      for (const seg of segments) {
        if (consumed >= targetPts) break;
        const remaining = targetPts - consumed;
        const take = Math.min(seg.points.length, remaining);
        consumed += take;
        if (take < 2) continue;

        const positions = new Float32Array(take * 3);
        for (let i = 0; i < take; i++) {
          const p = seg.points[i];
          positions[i * 3] = p.x;
          positions[i * 3 + 1] = p.y;
          positions[i * 3 + 2] = p.z;
        }
        const lineGeom = new THREE.BufferGeometry();
        lineGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

        // Subtle warm copper-gold gradient across layers so layers are visually distinct
        const layerT = segments.length > 1 ? seg.layer / (segments.length - 1) : 0;
        const color = new THREE.Color().setHSL(0.065 + layerT * 0.04, 0.82, 0.52 + layerT * 0.12);
        const lineMat = new THREE.LineBasicMaterial({
          color,
          clippingPlanes: activeClipPlanes,
        });
        wireGroup.add(new THREE.Line(lineGeom, lineMat));
      }
    }

    // Render active winder machine physical build envelope (cylinder aligned along Z axis)
    const envGroup = machineEnvelopeGroupRef.current;
    if (envGroup) {
      while (envGroup.children.length > 0) {
        const child = envGroup.children.pop() as THREE.LineSegments;
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }

      if (showMachineBounds && result.machineId !== 'design_only') {
        const radius = result.machine.limits.maxWorkpieceOdMm / 2;
        const length = result.machine.limits.maxWindingLengthMm;
        const cyl = new THREE.CylinderGeometry(radius, radius, length, 36, 1, true);
        // CylinderGeometry axis is Y -> rotate onto Z symmetry axis
        cyl.rotateX(Math.PI / 2);
        const edges = new THREE.EdgesGeometry(cyl, 18);
        cyl.dispose();
        const envMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.28,
        });
        envGroup.add(new THREE.LineSegments(edges, envMat));
      }
    }
  }, [result, cutaway, wireframe, showEnvelope, showWirePath, showRotor, showMachineBounds, windProgress]);

  const hasRotor = result.assembly.parts.some((p) => p.role === 'rotor');
  const isMotor = Boolean(result.motorDiagram);

  const handleResetCamera = () => {
    const cam = cameraRef.current;
    const ctrls = controlsRef.current;
    if (!cam || !ctrls) return;
    const b = result.assembly.boundsMm;
    const maxSpan = Math.max(
      b.max.x - b.min.x,
      b.max.y - b.min.y,
      b.max.z - b.min.z,
      40
    );
    cam.position.set(maxSpan * 1.45, maxSpan * 1.05, maxSpan * 1.45);
    ctrls.target.set(0, 0, 0);
    ctrls.update();
  };

  const togglePlay = () => {
    if (!isPlaying && windProgress >= 99.5) {
      setWindProgress(0);
    }
    setIsPlaying((p) => !p);
  };

  return (
    <div className="viewport-shell">
      <div className="viewport-toolbar">
        <div className="toolbar-group">
          <button
            className={`tool-btn ${cutaway ? 'active' : ''}`}
            onClick={() => setCutaway((v) => !v)}
            title="50% Cutaway Section View"
          >
            <Scissors size={14} /> Cutaway
          </button>
          <button
            className={`tool-btn ${showWirePath ? 'active' : ''}`}
            onClick={() => setShowWirePath((v) => !v)}
            title="Toggle 3D Winding / Needle Trajectory"
          >
            <Waves size={14} /> Wire Path
          </button>
          <button
            className={`tool-btn ${showEnvelope ? 'active' : ''}`}
            onClick={() => setShowEnvelope((v) => !v)}
            title="Toggle Winding Solids"
          >
            <Eye size={14} /> Coils
          </button>
          {hasRotor && (
            <button
              className={`tool-btn ${showRotor ? 'active' : ''}`}
              onClick={() => setShowRotor((v) => !v)}
              title="Toggle Permanent Magnet Rotor Bell / Hub"
            >
              <Eye size={14} /> Rotor
            </button>
          )}
          {result.machineId !== 'design_only' && (
            <button
              className={`tool-btn ${showMachineBounds ? 'active' : ''}`}
              onClick={() => setShowMachineBounds((v) => !v)}
              title={`Show ${result.machine.shortName} physical clearance envelope (Ø${result.machine.limits.maxWorkpieceOdMm} × ${result.machine.limits.maxWindingLengthMm} mm)`}
            >
              <Box size={14} /> {result.machine.shortName} Envelope
            </button>
          )}
          <button
            className={`tool-btn ${wireframe ? 'active' : ''}`}
            onClick={() => setWireframe((v) => !v)}
            title="Toggle Mesh Wireframe"
          >
            <Grid3X3 size={14} /> Wireframe
          </button>
        </div>

        <div className="toolbar-group">
          <button className="tool-btn" onClick={handleResetCamera} title="Reset Camera">
            <RotateCcw size={14} /> Reset View
          </button>
        </div>
      </div>

      <div ref={containerRef} className="three-canvas-host" />

      <div className="viewport-overlay-bottom">
        <div className="scrubber-row">
          <button className="tool-btn primary-subtle" onClick={togglePlay}>
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            {isPlaying ? 'Pause' : isMotor ? 'Simulate Needle' : 'Simulate Wind'}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={windProgress}
            onChange={(e) => {
              setIsPlaying(false);
              setWindProgress(Number(e.target.value));
            }}
            className="scrubber-slider"
          />
          <span className="mono-badge">
            {Math.round((windProgress / 100) * result.winding.totalTurns)} / {result.winding.totalTurns} T
          </span>
        </div>

        <div className="legend-row">
          {result.motorDiagram?.stepperMeta ? (
            <>
              <span className="legend-item"><span className="swatch" style={{ background: '#8899ad' }} /> Stator Core</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#3b82f6' }} /> End-Caps (STL)</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#f97316' }} /> Phase A</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#38bdf8' }} /> Phase B</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#94a3b8' }} /> Toothed Rotor</span>
            </>
          ) : isMotor ? (
            <>
              <span className="legend-item"><span className="swatch" style={{ background: '#8899ad' }} /> Stator Core</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#3b82f6' }} /> End-Caps (STL)</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#e06c38' }} /> Ph A</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#22c55e' }} /> Ph B</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#38bdf8' }} /> Ph C</span>
            </>
          ) : (
            <>
              <span className="legend-item"><span className="swatch" style={{ background: '#94a3b8' }} /> Core</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#3b82f6' }} /> Bobbin (STL)</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#d97736' }} /> Copper Winding</span>
            </>
          )}
          {showMachineBounds && result.machineId !== 'design_only' && (
            <span className="legend-item">
              <span className="swatch" style={{ background: '#38bdf8' }} /> {result.machine.shortName} Max Ø{result.machine.limits.maxWorkpieceOdMm}×{result.machine.limits.maxWindingLengthMm} mm
            </span>
          )}
          <span className="legend-hint">Drag: Orbit · Right-Drag: Pan · Scroll: Zoom</span>
        </div>
      </div>
    </div>
  );
};
