// PINKORI Engine Luau runtime and Roblox-like scene API.
// Luau executes in WebAssembly. Only explicit engine APIs are exposed to scripts.
let runtimeModulePromise;

async function loadRuntime() {
  if (!runtimeModulePromise) {
    runtimeModulePromise = import('https://cdn.jsdelivr.net/npm/luau-web@1.5.1/dist/luauweb.min.js');
  }
  return runtimeModulePromise;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const colorToHex = value => {
  if (typeof value === 'number') return '#' + (value >>> 0).toString(16).padStart(6, '0').slice(-6);
  if (value && typeof value === 'object' && 'R' in value) {
    const c = n => Math.round(clamp(n, 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + c(value.R) + c(value.G) + c(value.B);
  }
  return String(value || '#4d91ff');
};

class LuauSignal {
  constructor() { this.listeners = new Set(); }
  Connect(callback) {
    if (typeof callback !== 'function') throw new Error('Connect expects a function');
    const connection = { Connected: true, Disconnect: () => {
      connection.Connected = false;
      this.listeners.delete(callback);
    }};
    this.listeners.add(callback);
    return connection;
  }
  Once(callback) {
    let connection;
    connection = this.Connect((...args) => { connection.Disconnect(); callback(...args); });
    return connection;
  }
  Fire(...args) {
    for (const callback of [...this.listeners]) {
      try { Promise.resolve(callback(...args)).catch(error => console.error('[PINKORI Luau event]', error)); }
      catch (error) { console.error('[PINKORI Luau event]', error); }
    }
  }
}

class EngineInstance {
  constructor(className, engine, parent = null, existingMesh = null) {
    this.ClassName = className;
    this._engine = engine;
    this._mesh = existingMesh;
    this._parent = parent;
    this._children = [];
    this._name = existingMesh?.name || className;
    this._position = { X: existingMesh?.position.x || 0, Y: existingMesh?.position.y || 0, Z: existingMesh?.position.z || 0 };
    this._size = existingMesh ? { X: existingMesh.scale.x * 1.25, Y: existingMesh.scale.y * 1.25, Z: existingMesh.scale.z * 1.25 } : { X: 1.25, Y: 1.25, Z: 1.25 };
    this._color = existingMesh?.material?.color ? '#' + existingMesh.material.color.getHexString() : '#4d91ff';
    this._transparency = existingMesh?.material?.opacity !== undefined ? 1 - existingMesh.material.opacity : 0;
    this._visible = existingMesh?.visible !== false;
    this._anchored = true;
    this._canCollide = true;
    this._destroyed = false;
    this.Changed = new LuauSignal();
    this.Touched = new LuauSignal();
    if (parent?._children) parent._children.push(this);
  }
  _changed(property) {
    this.Changed.Fire(property);
    this._engine?.onChanged?.(this, property);
  }
  get Name() { return this._mesh?.name || this._name; }
  set Name(value) {
    this._name = String(value);
    if (this._mesh) this._mesh.name = this._name;
    this._changed('Name');
  }
  get Parent() { return this._parent; }
  set Parent(value) {
    if (this._parent?._children) this._parent._children = this._parent._children.filter(child => child !== this);
    this._parent = value || null;
    if (this._parent?._children && !this._parent._children.includes(this)) this._parent._children.push(this);
    if (this._mesh && this._parent?.ClassName === 'Workspace') this._engine?.attachPart?.(this._mesh);
    else if (!this._mesh && this._parent?.ClassName === 'Workspace' && ['Part','SpawnLocation','Sphere','Cylinder','Cone','Plane'].includes(this.ClassName)) {
      this._mesh = this._engine?.createPart?.({
        type: this.ClassName,
        name: this._name,
        x: this._position.X, y: this._position.Y, z: this._position.Z,
        color: this._color,
        visible: this._visible,
        opacity: 1 - this._transparency
      }) || null;
      this._applyMeshProperties();
    }
    this._changed('Parent');
  }
  get Position() {
    if (this._mesh) return { X: this._mesh.position.x, Y: this._mesh.position.y, Z: this._mesh.position.z };
    return { ...this._position };
  }
  set Position(value) {
    this._position = { X: Number(value?.X ?? value?.x) || 0, Y: Number(value?.Y ?? value?.y) || 0, Z: Number(value?.Z ?? value?.z) || 0 };
    if (this._mesh) this._mesh.position.set(this._position.X, this._position.Y, this._position.Z);
    this._changed('Position');
  }
  get Size() { return { ...this._size }; }
  set Size(value) {
    this._size = { X: Math.max(.01, Number(value?.X ?? value?.x) || 1.25), Y: Math.max(.01, Number(value?.Y ?? value?.y) || 1.25), Z: Math.max(.01, Number(value?.Z ?? value?.z) || 1.25) };
    if (this._mesh) this._mesh.scale.set(this._size.X / 1.25, this._size.Y / 1.25, this._size.Z / 1.25);
    this._changed('Size');
  }
  get Color() { return this._mesh?.material?.color ? '#' + this._mesh.material.color.getHexString() : this._color; }
  set Color(value) {
    this._color = colorToHex(value);
    if (this._mesh?.material?.color) this._mesh.material.color.set(this._color);
    this._changed('Color');
  }
  get Transparency() { return this._mesh?.material ? 1 - this._mesh.material.opacity : this._transparency; }
  set Transparency(value) {
    this._transparency = clamp(value, 0, 1);
    if (this._mesh?.material) {
      this._mesh.material.transparent = this._transparency > 0;
      this._mesh.material.opacity = 1 - this._transparency;
      this._mesh.material.needsUpdate = true;
    }
    this._changed('Transparency');
  }
  get Anchored() { return this._anchored; }
  set Anchored(value) { this._anchored = Boolean(value); this._changed('Anchored'); }
  get CanCollide() { return this._canCollide; }
  set CanCollide(value) { this._canCollide = Boolean(value); this._changed('CanCollide'); }
  get Visible() { return this._mesh ? this._mesh.visible : this._visible; }
  set Visible(value) {
    this._visible = Boolean(value);
    if (this._mesh) this._mesh.visible = this._visible;
    this._changed('Visible');
  }
  getChildren() { return [...this._children]; }
  GetChildren() { return this.getChildren(); }
  GetDescendants() {
    const result = [];
    const visit = node => node._children.forEach(child => { result.push(child); visit(child); });
    visit(this);
    return result;
  }
  FindFirstChild(name) { return this._children.find(child => child.Name === String(name)) || null; }
  WaitForChild(name) {
    const found = this.FindFirstChild(name);
    return Promise.resolve(found);
  }
  GetPropertyChangedSignal(property) {
    const signal = new LuauSignal();
    const connection = this.Changed.Connect(changed => { if (changed === property) signal.Fire(); });
    signal._sourceConnection = connection;
    return signal;
  }
  Destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const child of [...this._children]) child.Destroy();
    if (this._parent?._children) this._parent._children = this._parent._children.filter(child => child !== this);
    if (this._mesh) this._engine?.removePart?.(this._mesh);
    this._parent = null;
    this._children = [];
    this._changed('Destroy');
  }
  _applyMeshProperties() {
    if (!this._mesh) return;
    this._mesh.name = this._name;
    this._mesh.position.set(this._position.X, this._position.Y, this._position.Z);
    this._mesh.scale.set(this._size.X / 1.25, this._size.Y / 1.25, this._size.Z / 1.25);
    if (this._mesh.material?.color) this._mesh.material.color.set(this._color);
    this._mesh.visible = this._visible;
    if (this._mesh.material) {
      this._mesh.material.transparent = this._transparency > 0;
      this._mesh.material.opacity = 1 - this._transparency;
    }
  }
}

export async function runLuaScript(source, context = {}) {
  const { LuauState, Mutable } = await loadRuntime();
  if (!LuauState?.createAsync || !Mutable) throw new Error('Luau runtime could not be initialized.');

  const engine = context.engine || {};
  const lighting = context.lighting || {};
  const log = (level, args) => {
    const message = args.map(value => value === null || value === undefined ? 'nil' : String(value)).join('\t');
    if (level === 'warn') console.warn('[PINKORI Luau]', message);
    context.log?.(message);
  };

  const workspace = new EngineInstance('Workspace', engine);
  const replicatedStorage = new EngineInstance('ReplicatedStorage', engine);
  const lightingService = {
    Name: 'Lighting',
    get ClockTime() { return lighting.getTimeOfDay?.() ?? 14; },
    set ClockTime(value) { lighting.setTimeOfDay?.(clamp(value, 0, 24)); },
    get Brightness() { return lighting.getSunIntensity?.() ?? 3.2; },
    set Brightness(value) { lighting.setSunIntensity?.(clamp(value, 0, 6)); },
    get Ambient() { return lighting.getAmbientLight?.() ?? '#c9dcff'; },
    set Ambient(value) { lighting.setAmbientLight?.(colorToHex(value)); },
    get FogColor() { return lighting.getFogColor?.() ?? '#a6cbdc'; },
    set FogColor(value) { lighting.setFogColor?.(colorToHex(value)); }
  };
  const localPlayer = { Name: 'Player', UserId: 0, DisplayName: 'Player', Character: null };
  const players = { Name: 'Players', LocalPlayer: localPlayer, GetPlayers: () => [localPlayer] };
  const services = { Workspace: workspace, Lighting: lightingService, Players: players, ReplicatedStorage: replicatedStorage };
  const game = {
    Name: 'PINKORI',
    PlaceId: 0,
    GetService(name) {
      const service = services[String(name)];
      if (!service) throw new Error('Service is not available: ' + name);
      return service;
    }
  };
  Object.assign(game, services);

  const instanceApi = {
    new(className) {
      const supported = ['Part','SpawnLocation','Sphere','Cylinder','Cone','Plane','Folder','Model'];
      const name = String(className);
      if (!supported.includes(name)) throw new Error('Unsupported Instance class: ' + name);
      return Mutable(new EngineInstance(name, engine));
    }
  };
  const vector3 = {
    new: (x = 0, y = 0, z = 0) => ({ X: Number(x) || 0, Y: Number(y) || 0, Z: Number(z) || 0 }),
    zero: { X: 0, Y: 0, Z: 0 },
    one: { X: 1, Y: 1, Z: 1 }
  };
  const color3 = {
    new: (r, g, b) => ({ R: clamp(r, 0, 1), G: clamp(g, 0, 1), B: clamp(b, 0, 1) }),
    fromRGB: (r, g, b) => ({ R: clamp(r, 0, 255) / 255, G: clamp(g, 0, 255) / 255, B: clamp(b, 0, 255) / 255 }),
    fromHex: hex => colorToHex(hex)
  };
  const sceneInstances = (engine.getParts?.() || []).map(mesh =>
    new EngineInstance(mesh.userData?.type || 'Part', engine, workspace, mesh)
  );
  const target = context.object
    ? (sceneInstances.find(instance => instance._mesh === context.object) ||
       new EngineInstance(context.object.userData?.type || 'Part', engine, workspace, context.object))
    : null;
  const scriptObject = new EngineInstance('Script', engine);
  scriptObject.Name = 'Script';
  scriptObject.Parent = target || workspace;

  const state = await LuauState.createAsync({
    print: (...args) => log('print', args),
    warn: (...args) => log('warn', args),
    wait: async seconds => new Promise(resolve => setTimeout(resolve, clamp(Number(seconds) * 1000, 0, 5000))),
    task: { wait: async seconds => new Promise(resolve => setTimeout(resolve, clamp(Number(seconds) * 1000, 0, 5000))) },
    game: Mutable(game),
    workspace: Mutable(workspace),
    script: Mutable(scriptObject),
    Instance: Mutable(instanceApi),
    Vector3: Mutable(vector3),
    Color3: Mutable(color3),
    setName: name => { if (target) target.Name = name; },
    setColor: color => { if (target) target.Color = color; },
    setPosition: (x, y, z) => { if (target) target.Position = vector3.new(x, y, z); },
    setVisible: visible => { if (target) target.Visible = visible; },
    setTimeOfDay: hour => lighting.setTimeOfDay?.(clamp(hour, 0, 24)),
    setAmbientLight: (color, intensity) => lighting.setAmbientLight?.(colorToHex(color), Number(intensity)),
    setSunIntensity: intensity => lighting.setSunIntensity?.(Number(intensity)),
    setFogColor: color => lighting.setFogColor?.(colorToHex(color)),
    tweenTimeOfDay: (hour, seconds) => lighting.tweenTimeOfDay?.(clamp(hour, 0, 24), Number(seconds))
  });

  try {
    const run = state.loadstring(String(source || ''), 'PINKORI Script', true);
    if (typeof run !== 'function') throw new Error(String(run || 'Luau compile failed'));
    await run();
    engine.refresh?.();
    return 'Luau script finished';
  } catch (error) {
    throw new Error(error?.message || String(error));
  }
}
