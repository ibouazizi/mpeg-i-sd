// glTF 2.0 (ISO/IEC 12113) and MPEG extension types, limited to the properties this engine reads.

export interface Extensible {
  name?: string;
  extensions?: Record<string, any>;
  extras?: any;
}

export interface GltfAccessor extends Extensible {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: AccessorType;
  min?: number[];
  max?: number[];
  sparse?: {
    count: number;
    indices: { bufferView: number; byteOffset?: number; componentType: number };
    values: { bufferView: number; byteOffset?: number };
  };
  extensions?: { MPEG_accessor_timed?: MpegAccessorTimed; [k: string]: any };
}
export type AccessorType = 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT2' | 'MAT3' | 'MAT4';

export interface GltfBufferView extends Extensible { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }
export interface GltfBuffer extends Extensible {
  uri?: string;
  byteLength: number;
  extensions?: { MPEG_buffer_circular?: MpegBufferCircular; [k: string]: any };
}
export interface GltfImage extends Extensible { uri?: string; mimeType?: string; bufferView?: number }
export interface GltfSampler extends Extensible {
  magFilter?: number; minFilter?: number; wrapS?: number; wrapT?: number;
  extensions?: { MPEG_sampler_YCbCr?: MpegSamplerYCbCr; [k: string]: any };
}
export interface GltfTexture extends Extensible {
  sampler?: number; source?: number;
  extensions?: { MPEG_texture_video?: MpegTextureVideo; [k: string]: any };
}
export interface TextureInfo extends Extensible { index: number; texCoord?: number; scale?: number; strength?: number }
export interface GltfMaterial extends Extensible {
  pbrMetallicRoughness?: {
    baseColorFactor?: number[]; baseColorTexture?: TextureInfo; metallicFactor?: number; roughnessFactor?: number;
    metallicRoughnessTexture?: TextureInfo;
  };
  normalTexture?: TextureInfo; occlusionTexture?: TextureInfo; emissiveTexture?: TextureInfo; emissiveFactor?: number[];
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND'; alphaCutoff?: number; doubleSided?: boolean;
  extensions?: { MPEG_material_stereo?: { layers: StereoLayer[] }; [k: string]: any };
}
export interface GltfPrimitive extends Extensible {
  attributes: Record<string, number>; indices?: number; material?: number; mode?: number; targets?: Record<string, number>[];
}
export interface GltfMesh extends Extensible { primitives: GltfPrimitive[]; weights?: number[] }
export interface GltfNode extends Extensible {
  children?: number[]; mesh?: number; skin?: number; camera?: number; matrix?: number[];
  translation?: number[]; rotation?: number[]; scale?: number[]; weights?: number[];
}
export interface GltfSkin extends Extensible { inverseBindMatrices?: number; joints: number[]; skeleton?: number }
export interface GltfCamera extends Extensible {
  type: 'perspective' | 'orthographic';
  perspective?: { yfov: number; aspectRatio?: number; znear: number; zfar?: number };
  orthographic?: { xmag: number; ymag: number; znear: number; zfar: number };
}
export interface GltfAnimation extends Extensible {
  channels: { sampler: number; target: { node?: number; path: 'translation' | 'rotation' | 'scale' | 'weights' } }[];
  samplers: { input: number; output: number; interpolation?: 'LINEAR' | 'STEP' | 'CUBICSPLINE' }[];
}
export interface GltfScene extends Extensible { nodes?: number[] }
export interface PunctualLight extends Extensible {
  type: 'directional' | 'point' | 'spot'; color?: number[]; intensity?: number; range?: number;
  spot?: { innerConeAngle?: number; outerConeAngle?: number };
}

export interface Gltf extends Extensible {
  asset: { version: string; generator?: string };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scene?: number;
  scenes?: GltfScene[];
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  materials?: GltfMaterial[];
  textures?: GltfTexture[];
  images?: GltfImage[];
  samplers?: GltfSampler[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: GltfBuffer[];
  skins?: GltfSkin[];
  cameras?: GltfCamera[];
  animations?: GltfAnimation[];
}

// ---------------------------------------------------------------- clause 5
export interface MpegMediaTrack { track: string; codecs?: string }
export interface MpegMediaAlternative { mimeType: string; uri: string; tracks?: MpegMediaTrack[]; extraParams?: any }
export interface MpegMediaItem {
  name?: string; startTime?: number; startTimeOffset?: number; endTimeOffset?: number; autoplay?: boolean; autoplayGroup?: number;
  loop?: boolean; controls?: boolean; alternatives: MpegMediaAlternative[];
}
export interface MpegAccessorTimed { immutable?: boolean; bufferView?: number; suggestedUpdateRate?: number }
export interface MpegBufferCircular { count?: number; media: number; tracks?: number[] }
export interface MpegTextureVideo { accessor: number; width: number; height: number; format?: string }
export interface MpegMeshLinking { correspondence: number; mesh: number; pose: number; weights?: number }
export interface MpegSceneDynamic { media: number; track?: number }
export interface MpegAnimationTiming { accessor: number }
export interface MpegViewport { name?: string; translation?: number; rotation?: number; type?: 'perspective' | 'orthographic'; parameters?: number }
export interface MpegAudioSource {
  id: number; type: 'Object' | 'HOA'; targetSampleRate?: number; pregain?: number; playbackSpeed?: number;
  attenuation?: 'noAttenuation' | 'inverseDistance' | 'linearDistance' | 'exponentialDistance' | 'custom';
  attenuationParameters?: number[]; referenceDistance?: number; accessors: number[]; reverbFeed?: number[]; reverbFeedGain?: number[];
  isCluster?: boolean; clusterProperties?: { sourceId: number[]; radius?: number };
}
export interface MpegReverb { id: number; bypass?: boolean; predelay?: number; properties: { frequency: number; RT60: number; DSR: number }[] }
export interface MpegAudioSpatial { sources?: MpegAudioSource[]; listener?: { id: number }; reverbs?: MpegReverb[] }

// ---------------------------------------------------------------- clause 8.1
export interface MpegTrackable {
  type: number; path?: string; geometricConstraint?: number; markerNode?: number; coordinates?: number[]; trackableId?: string;
  /** Other names of `coordinates` in the published schema. */
  coordinate?: number[]; geoCoordinate?: number[];
}
export interface SpatialComputingConfig {
  scanOptions?: number[]; scanDetails?: { primitivesNumber?: number; textureOption?: number };
  scanUpdate?: { occurrence?: number; numberOfFrames?: number }; scanVolumes?: any[]; realSemantic?: string[];
  lightOptions?: number[]; lightUpdate?: { occurrence?: number; numberOfFrames?: number };
}
export interface MpegAnchor {
  trackable: number; requiresAnchoring: boolean; minimumRequiredSpace?: number[]; aligned?: number; actions?: number[]; light?: number;
  recommendedSpatialComputingConfig?: SpatialComputingConfig;
}

// ---------------------------------------------------------------- clause 8.2
export interface TriggerPrimitive {
  type?: number; boundary?: number; transformationMatrix?: number[]; width?: number; height?: number; length?: number; radius?: number;
  centroid?: number[]; baseCentroid?: number[]; topCentroid?: number[];
}
export interface MultiUsers { multiCondition?: number; duration?: number; number?: number }
export interface SceneTrigger {
  type: number; nodes?: number[]; primitives?: TriggerPrimitive[]; referenceNode?: number; distanceLowerLimit?: number;
  distanceUpperLimit?: number; userInputDescription?: string; cameraNode?: number; extras?: { multiUsers?: MultiUsers };
}
export interface NodePhysics {
  needPreciseCollisionDetection?: boolean; linearDamping?: number; angularDamping?: number; useGravity: boolean; mass: number;
  restitution: number; staticFriction: number; dynamicFriction: number;
}
export interface NodeTrigger {
  type: number; collider?: number; isStatic?: boolean; physics?: NodePhysics; primitives?: TriggerPrimitive[]; allowOcclusion?: boolean;
  upperDistanceWeight?: number; lowerDistanceWeight?: number; userInputParameters?: string[]; allowsPartialOcclusion?: boolean;
  nodes?: number[]; mesh?: number;
}
export interface SceneAction {
  type: number; delay?: number; nodes?: number[]; activationStatus?: number; transform?: number[]; animation?: number;
  animationControl?: number; media?: number; mediaControl?: number; manipulateActionType?: number; axis?: number[];
  userInputDescription?: string; material?: number; avatarAction?: string;
}
export interface SceneBehavior {
  triggers: number[]; actions: number[]; triggersCombinationControl: string; triggersActivationControl: number; actionsControl: number;
  interruptAction?: number; priority?: number;
}
export interface ScenePhysics {
  recommendedPhysicsHighPrecision?: boolean; gravity?: number; recommendedPhysicsFrameRate?: number; bounceThreshold?: number;
}
export interface MpegSceneInteractivity { physics?: ScenePhysics; triggers: SceneTrigger[]; actions: SceneAction[]; behaviors: SceneBehavior[] }

// ---------------------------------------------------------------- clause 8.4
export type LightNature = number | string;
export interface MpegTextureLight {
  name?: string; nature?: LightNature; position?: number[]; projection?: number | string; rotationAccessor?: number;
  intensityAccessor?: number; irradianceAccessor: number; specularImages: number[];
}
export interface MpegPunctualLight { light: number; nature: LightNature; color_accessor?: number; intensity_accessor?: number; range_accessor?: number }

// ---------------------------------------------------------------- Annex G
export interface MpegSamplerYCbCr {
  ycbcrModel?: number; ycbcrRange?: number; chromaFilter?: number; components?: number[]; xChromaOffset?: number; yChromaOffset?: number;
}
export interface StereoLayer { primaryReference: boolean; texture: number; eyeChannel: 0 | 1 }
export interface NodeMappingUpdate {
  synchronizationOccurrences?: number[]; events?: number[]; frameNumber?: number; synchronizationOccurrenceCombination?: string;
}
export interface NodeMapping {
  component?: string; source: number; referenceId: number; transform?: number[]; updateRecommendation?: NodeMappingUpdate;
  supportsInteractivity?: boolean;
}
export interface SplatStitching {
  mesh?: number; primitive?: number; vertices?: number; faces?: number; weights?: number; distances?: number; displacement?: number;
}
export interface SplatTransport {
  shEncoding: {
    layout: 'khrPacked' | 'mpegProgressive' | 'mpegPerChannel'; maxDegree: number; dcFromColor0: boolean;
    mpegProgressive?: { first: number; second?: number; third?: number }; mpegPerChannel?: { r: number; g: number; b: number };
    progressive?: { stages: { accessors: number[] }[] };
  };
  progressive?: { stages: { accessors: number[] }[] };
  stitching?: SplatStitching;
}
