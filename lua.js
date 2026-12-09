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
const THREE_DEG = value => (Number(value) || 0) * 180 / Math.PI;
const DEG_THREE = value => (Number(value) || 0) * Math.PI / 180;
const colorToHex = value => {
  if (typeof value === 'number') return '#' + (value >>> 0).toString(16).padStart(6, '0').slice(-6);
  if (value && typeof value === 'object' && 'R' in value) {
    const c = n => Math.round(clamp(n, 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + c(value.R) + c(value.G) + c(value.B);
  }
  return String(value || '#4d91ff');
};

function makeVector3(x = 0, y = 0, z = 0) {
  const vector = {
    X: Number(x) || 0, Y: Number(y) || 0, Z: Number(z) || 0,
    Dot(other) { return this.X * (other?.X ?? other?.x ?? 0) + this.Y * (other?.Y ?? other?.y ?? 0) + this.Z * (other?.Z ?? other?.z ?? 0); },
    Cross(other) {
      const ox = Number(other?.X ?? other?.x) || 0, oy = Number(other?.Y ?? other?.y) || 0, oz = Number(other?.Z ?? other?.z) || 0;
      return makeVector3(this.Y * oz - this.Z * oy, this.Z * ox - this.X * oz, this.X * oy - this.Y * ox);
    },
    Lerp(other, alpha) {
      const t = clamp(alpha, 0, 1);
      return makeVector3(this.X + ((other?.X ?? other?.x ?? 0) - this.X) * t, this.Y + ((other?.Y ?? other?.y ?? 0) - this.Y) * t, this.Z + ((other?.Z ?? other?.z ?? 0) - this.Z) * t);
    },
    FuzzyEq(other, epsilon = 0.0001) {
      return Math.abs(this.X - (other?.X ?? other?.x ?? 0)) <= epsilon &&
        Math.abs(this.Y - (other?.Y ?? other?.y ?? 0)) <= epsilon &&
        Math.abs(this.Z - (other?.Z ?? other?.z ?? 0)) <= epsilon;
    },
    Min(other) { return makeVector3(Math.min(this.X, other?.X ?? other?.x ?? 0), Math.min(this.Y, other?.Y ?? other?.y ?? 0), Math.min(this.Z, other?.Z ?? other?.z ?? 0)); },
    Max(other) { return makeVector3(Math.max(this.X, other?.X ?? other?.x ?? 0), Math.max(this.Y, other?.Y ?? other?.y ?? 0), Math.max(this.Z, other?.Z ?? other?.z ?? 0)); },
    Abs() { return makeVector3(Math.abs(this.X), Math.abs(this.Y), Math.abs(this.Z)); },
    Floor() { return makeVector3(Math.floor(this.X), Math.floor(this.Y), Math.floor(this.Z)); },
    Ceil() { return makeVector3(Math.ceil(this.X), Math.ceil(this.Y), Math.ceil(this.Z)); },
    Sign() { return makeVector3(Math.sign(this.X), Math.sign(this.Y), Math.sign(this.Z)); },
    ToString() { return `${this.X}, ${this.Y}, ${this.Z}`; }
  };
  Object.defineProperties(vector, {
    Magnitude: { enumerable: true, get() { return Math.hypot(this.X, this.Y, this.Z); } },
    Unit: { enumerable: true, get() { const length = this.Magnitude; return length > 0 ? makeVector3(this.X / length, this.Y / length, this.Z / length) : makeVector3(); } }
  });
  return vector;
}

function makeColor3(r = 0, g = 0, b = 0) {
  const color = { R: clamp(r, 0, 1), G: clamp(g, 0, 1), B: clamp(b, 0, 1) };
  color.Lerp = (other, alpha) => {
    const t = clamp(alpha, 0, 1);
    return makeColor3(color.R + ((other?.R ?? 0) - color.R) * t, color.G + ((other?.G ?? 0) - color.G) * t, color.B + ((other?.B ?? 0) - color.B) * t);
  };
  color.ToHex = () => colorToHex(color);
  color.ToHSV = () => {
    const max = Math.max(color.R, color.G, color.B), min = Math.min(color.R, color.G, color.B), delta = max - min;
    let hue = 0;
    if (delta) {
      if (max === color.R) hue = ((color.G - color.B) / delta) % 6;
      else if (max === color.G) hue = (color.B - color.R) / delta + 2;
      else hue = (color.R - color.G) / delta + 4;
      hue /= 6;
      if (hue < 0) hue += 1;
    }
    return { H: hue, S: max === 0 ? 0 : delta / max, V: max };
  };
  return color;
}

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
    this._rotation = { X: THREE_DEG(existingMesh?.rotation.x), Y: THREE_DEG(existingMesh?.rotation.y), Z: THREE_DEG(existingMesh?.rotation.z) };
    this._size = existingMesh ? { X: existingMesh.scale.x * 1.25, Y: existingMesh.scale.y * 1.25, Z: existingMesh.scale.z * 1.25 } : { X: 1.25, Y: 1.25, Z: 1.25 };
    this._color = existingMesh?.material?.color ? '#' + existingMesh.material.color.getHexString() : '#4d91ff';
    this._transparency = existingMesh?.material?.opacity !== undefined ? 1 - existingMesh.material.opacity : 0;
    this._visible = existingMesh?.visible !== false;
    this._anchored = existingMesh?.userData?.anchored !== false;
    this._canCollide = existingMesh?.userData?.canCollide !== false;
    this._mass = Math.max(0.05, Number(existingMesh?.userData?.mass) || 1);
    this._friction = Math.max(0, Math.min(1, Number(existingMesh?.userData?.friction ?? 0.7)));
    this._bounciness = Math.max(0, Math.min(1, Number(existingMesh?.userData?.bounciness) || 0));
    this._linearVelocity = { X: existingMesh?.userData?.physicsVelocity?.x || 0, Y: existingMesh?.userData?.physicsVelocity?.y || 0, Z: existingMesh?.userData?.physicsVelocity?.z || 0 };
    this._angularVelocity = { X: existingMesh?.userData?.physicsAngularVelocity?.x || 0, Y: existingMesh?.userData?.physicsAngularVelocity?.y || 0, Z: existingMesh?.userData?.physicsAngularVelocity?.z || 0 };
    this._destroyed = false;
    this.Changed = new LuauSignal();
    this.Touched = new LuauSignal();
    this.ChildAdded = new LuauSignal();
    this.ChildRemoved = new LuauSignal();
    this.AncestryChanged = new LuauSignal();
    this._attributes = Object.create(null);
    if (parent?._children) {
      parent._children.push(this);
      parent.ChildAdded?.Fire(this);
    }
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
    const nextParent = value || null;
    if (nextParent === this._parent) return;
    if (nextParent === this || (nextParent && this.GetDescendants().includes(nextParent))) {
      throw new Error('Cannot create a cyclic Instance hierarchy');
    }
    const previousParent = this._parent;
    if (previousParent?._children) {
      previousParent._children = previousParent._children.filter(child => child !== this);
      previousParent.ChildRemoved?.Fire(this);
    }
    this._parent = nextParent;
    if (this._parent?._children && !this._parent._children.includes(this)) {
      this._parent._children.push(this);
      this._parent.ChildAdded?.Fire(this);
    }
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
    this.AncestryChanged.Fire(this, this._parent);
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
  get Rotation() { if (this._mesh) return { X: THREE_DEG(this._mesh.rotation.x), Y: THREE_DEG(this._mesh.rotation.y), Z: THREE_DEG(this._mesh.rotation.z) }; return { ...this._rotation }; }
  set Rotation(value) {
    this._rotation = { X: Number(value?.X ?? value?.x) || 0, Y: Number(value?.Y ?? value?.y) || 0, Z: Number(value?.Z ?? value?.z) || 0 };
    if (this._mesh) this._mesh.rotation.set(DEG_THREE(this._rotation.X), DEG_THREE(this._rotation.Y), DEG_THREE(this._rotation.Z));
    this._changed('Rotation');
  }
  get Orientation() { return this.Rotation; }
  set Orientation(value) { this.Rotation = value; }
  MoveTo(position) { this.Position = position; }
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
  set Anchored(value) { this._anchored = Boolean(value); if (this._mesh) { this._mesh.userData.anchored = this._anchored; if (this._anchored) this.AssemblyLinearVelocity = { X: 0, Y: 0, Z: 0 }; } this._changed('Anchored'); }
  get CanCollide() { return this._canCollide; }
  set CanCollide(value) { this._canCollide = Boolean(value); if (this._mesh) this._mesh.userData.canCollide = this._canCollide; this._changed('CanCollide'); }
  get Mass() { return this._mass; }
  set Mass(value) { this._mass = Math.max(0.05, Number(value) || 1); if (this._mesh) this._mesh.userData.mass = this._mass; this._changed('Mass'); }
  get Friction() { return this._friction; }
  set Friction(value) { this._friction = clamp(value, 0, 1); if (this._mesh) this._mesh.userData.friction = this._friction; this._changed('Friction'); }
  get Bounciness() { return this._bounciness; }
  set Bounciness(value) { this._bounciness = clamp(value, 0, 1); if (this._mesh) this._mesh.userData.bounciness = this._bounciness; this._changed('Bounciness'); }
  get AssemblyLinearVelocity() { if (this._mesh?.userData?.physicsVelocity) { const v=this._mesh.userData.physicsVelocity; return { X:v.x,Y:v.y,Z:v.z }; } return { ...this._linearVelocity }; }
  set AssemblyLinearVelocity(value) { this._linearVelocity = { X:Number(value?.X ?? value?.x)||0,Y:Number(value?.Y ?? value?.y)||0,Z:Number(value?.Z ?? value?.z)||0 }; if (this._mesh) { const v=this._mesh.userData.physicsVelocity; if (v?.set) v.set(this._linearVelocity.X,this._linearVelocity.Y,this._linearVelocity.Z); else this._mesh.userData.physicsVelocity = {x:this._linearVelocity.X,y:this._linearVelocity.Y,z:this._linearVelocity.Z}; } this._changed('AssemblyLinearVelocity'); }
  get AssemblyAngularVelocity() { if (this._mesh?.userData?.physicsAngularVelocity) { const v=this._mesh.userData.physicsAngularVelocity; return { X:v.x,Y:v.y,Z:v.z }; } return { ...this._angularVelocity }; }
  set AssemblyAngularVelocity(value) { this._angularVelocity = { X:Number(value?.X ?? value?.x)||0,Y:Number(value?.Y ?? value?.y)||0,Z:Number(value?.Z ?? value?.z)||0 }; if (this._mesh) { const v=this._mesh.userData.physicsAngularVelocity; if (v?.set) v.set(this._angularVelocity.X,this._angularVelocity.Y,this._angularVelocity.Z); else this._mesh.userData.physicsAngularVelocity = {x:this._angularVelocity.X,y:this._angularVelocity.Y,z:this._angularVelocity.Z}; } this._changed('AssemblyAngularVelocity'); }
  ApplyImpulse(impulse) { const mass=Math.max(0.05,this.Mass); const current=this.AssemblyLinearVelocity; this.AssemblyLinearVelocity={X:current.X+(Number(impulse?.X ?? impulse?.x)||0)/mass,Y:current.Y+(Number(impulse?.Y ?? impulse?.y)||0)/mass,Z:current.Z+(Number(impulse?.Z ?? impulse?.z)||0)/mass}; }
  GetMass() { return this.Mass; }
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
  FindFirstChild(name, recursive = false) {
    const target = String(name);
    const direct = this._children.find(child => child.Name === target);
    if (direct || !recursive) return direct || null;
    for (const child of this._children) {
      const found = child.FindFirstChild(target, true);
      if (found) return found;
    }
    return null;
  }
  FindFirstChildWhichIsA(className, recursive = false) {
    const target = String(className);
    const matches = child => child.IsA(target);
    const direct = this._children.find(matches);
    if (direct || !recursive) return direct || null;
    for (const child of this._children) {
      if (matches(child)) return child;
      const found = child.FindFirstChildWhichIsA(target, true);
      if (found) return found;
    }
    return null;
  }
  IsA(className) {
    const target = String(className);
    const inheritance = {
      Part: ['BasePart','PVInstance','Instance'],
      SpawnLocation: ['Part','BasePart','PVInstance','Instance'],
      Sphere: ['BasePart','PVInstance','Instance'],
      Cylinder: ['BasePart','PVInstance','Instance'],
      Cone: ['BasePart','PVInstance','Instance'],
      Plane: ['BasePart','PVInstance','Instance'],
      Model: ['PVInstance','Instance'],
      Folder: ['Instance'],
      Workspace: ['Instance']
    };
    return this.ClassName === target || (inheritance[this.ClassName] || []).includes(target);
  }
  Clone() {
    const clone = new EngineInstance(this.ClassName, this._engine);
    clone._name = this._name;
    clone._position = { ...this.Position };
    clone._rotation = { ...this.Rotation };
    clone._size = { ...this.Size };
    clone._color = this.Color;
    clone._transparency = this.Transparency;
    clone._visible = this.Visible;
    clone._anchored = this.Anchored;
    clone._canCollide = this.CanCollide;
    clone._mass = this.Mass;
    clone._friction = this.Friction;
    clone._bounciness = this.Bounciness;
    clone._linearVelocity = { ...this.AssemblyLinearVelocity };
    clone._angularVelocity = { ...this.AssemblyAngularVelocity };
    clone._attributes = { ...this._attributes };
    for (const child of this._children) child.Clone().Parent = clone;
    return clone;
  }
  FindFirstAncestor(name) {
    let current = this.Parent;
    while (current) { if (current.Name === String(name)) return current; current = current.Parent; }
    return null;
  }
  FindFirstAncestorOfClass(className) {
    let current = this.Parent;
    while (current) { if (current.ClassName === String(className)) return current; current = current.Parent; }
    return null;
  }
  FindFirstAncestorWhichIsA(className) {
    let current = this.Parent;
    while (current) { if (current.IsA(className)) return current; current = current.Parent; }
    return null;
  }
  GetFullName() {
    const names = [];
    let current = this;
    while (current) { names.unshift(current.Name); current = current.Parent; }
    return names.join('.');
  }
  IsDescendantOf(ancestor) {
    let current = this.Parent;
    while (current) {
      if (current === ancestor) return true;
      current = current.Parent;
    }
    return false;
  }
  WaitForChild(name, timeoutSeconds) {
    const target = String(name);
    const found = this.FindFirstChild(target);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      let timer = null;
      const connection = this.ChildAdded.Connect(child => {
        if (child.Name !== target) return;
        connection.Disconnect();
        if (timer !== null) clearTimeout(timer);
        resolve(child);
      });
      if (Number.isFinite(Number(timeoutSeconds)) && Number(timeoutSeconds) > 0) {
        timer = setTimeout(() => {
          connection.Disconnect();
          reject(new Error('WaitForChild timed out: ' + target));
        }, Math.min(Number(timeoutSeconds) * 1000, 30000));
      }
    });
  }
  GetPropertyChangedSignal(property) {
    const signal = new LuauSignal();
    const connection = this.Changed.Connect(changed => { if (changed === property) signal.Fire(); });
    signal._sourceConnection = connection;
    return signal;
  }
  SetAttribute(name, value) {
    const key = String(name);
    if (value === undefined) delete this._attributes[key];
    else this._attributes[key] = value;
    this._changed('Attributes');
  }
  GetAttribute(name) { return this._attributes[String(name)] ?? null; }
  GetAttributes() { return { ...this._attributes }; }
  ClearAllChildren() {
    for (const child of [...this._children]) child.Destroy();
  }
  Destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const child of [...this._children]) child.Destroy();
    const previousParent = this._parent;
    if (previousParent?._children) {
      previousParent._children = previousParent._children.filter(child => child !== this);
      previousParent.ChildRemoved?.Fire(this);
    }
    if (this._mesh) this._engine?.removePart?.(this._mesh);
    this._parent = null;
    this._children = [];
    this.AncestryChanged.Fire(this, null);
    this._changed('Destroy');
  }
  _applyMeshProperties() {
    if (!this._mesh) return;
    this._mesh.name = this._name;
    this._mesh.position.set(this._position.X, this._position.Y, this._position.Z);
    this._mesh.rotation.set(DEG_THREE(this._rotation.X), DEG_THREE(this._rotation.Y), DEG_THREE(this._rotation.Z));
    this._mesh.scale.set(this._size.X / 1.25, this._size.Y / 1.25, this._size.Z / 1.25);
    if (this._mesh.material?.color) this._mesh.material.color.set(this._color);
    this._mesh.visible = this._visible;
    if (this._mesh.material) {
      this._mesh.material.transparent = this._transparency > 0;
      this._mesh.material.opacity = 1 - this._transparency;
    }
    this._mesh.userData.anchored = this._anchored;
    this._mesh.userData.canCollide = this._canCollide;
    this._mesh.userData.mass = this._mass;
    this._mesh.userData.friction = this._friction;
    this._mesh.userData.bounciness = this._bounciness;
    if (this._mesh.userData.physicsVelocity?.set) this._mesh.userData.physicsVelocity.set(this._linearVelocity.X,this._linearVelocity.Y,this._linearVelocity.Z);
    if (this._mesh.userData.physicsAngularVelocity?.set) this._mesh.userData.physicsAngularVelocity.set(this._angularVelocity.X,this._angularVelocity.Y,this._angularVelocity.Z);
  }
}

export async function runLuaScript(source, context = {}) {
  const { LuauState, Mutable } = await loadRuntime();
  if (!LuauState?.createAsync || !Mutable) throw new Error('Luau runtime could not be initialized.');

  const engine = context.engine || {};
  const lighting = context.lighting || {};
  const inventory = context.inventory || { add(){}, remove(){}, count(){return 0;}, has(){return false;} };
  const ui = context.ui || { setText(){}, setVisible(){}, setColor(){} };
  const events = context.events || { onPickup(){return {Disconnect(){}};} };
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
  const runService = { Name: 'RunService', IsClient: true, IsServer: false, Heartbeat: new LuauSignal(), RenderStepped: new LuauSignal() };
  const services = { Workspace: workspace, Lighting: lightingService, Players: players, ReplicatedStorage: replicatedStorage, RunService: runService };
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
    new: makeVector3,
    zero: makeVector3(0, 0, 0),
    one: makeVector3(1, 1, 1)
  };
  const color3 = {
    new: makeColor3,
    fromRGB: (r, g, b) => makeColor3(clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255),
    fromHex: hex => {
      const value = String(hex || '#000000').replace('#', '');
      if (!/^[0-9a-f]{6}$/i.test(value)) throw new Error('Color3.fromHex expects a six-digit hex color');
      return makeColor3(parseInt(value.slice(0, 2), 16) / 255, parseInt(value.slice(2, 4), 16) / 255, parseInt(value.slice(4, 6), 16) / 255);
    },
    fromHSV: (h, sat, value) => {
      const hue = ((Number(h) || 0) % 1 + 1) % 1, s = clamp(sat, 0, 1), v = clamp(value, 0, 1);
      const i = Math.floor(hue * 6), f = hue * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
      const channels = [[v,t,p],[q,v,p],[p,v,t],[p,q,v],[t,p,v],[v,p,q]][i % 6];
      return makeColor3(...channels);
    }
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
    task: {
      wait: async seconds => new Promise(resolve => setTimeout(resolve, clamp(Number(seconds) * 1000, 0, 60000))),
      spawn: (callback, ...args) => {
        const thread = { Cancelled: false, _timer: null };
        Promise.resolve().then(() => { if (!thread.Cancelled && typeof callback === 'function') return callback(...args); })
          .catch(error => console.error('[PINKORI task.spawn]', error));
        return thread;
      },
      defer: (callback, ...args) => {
        const thread = { Cancelled: false, _timer: null };
        queueMicrotask(() => { if (!thread.Cancelled && typeof callback === 'function') Promise.resolve(callback(...args)).catch(error => console.error('[PINKORI task.defer]', error)); });
        return thread;
      },
      delay: (seconds, callback, ...args) => {
        const thread = { Cancelled: false, _timer: null };
        thread._timer = setTimeout(() => {
          thread._timer = null;
          if (!thread.Cancelled && typeof callback === 'function') Promise.resolve(callback(...args)).catch(error => console.error('[PINKORI task.delay]', error));
        }, clamp(Number(seconds) * 1000, 0, 60000));
        return thread;
      },
      cancel: thread => {
        if (!thread || typeof thread !== 'object') return;
        thread.Cancelled = true;
        if (thread._timer !== null) clearTimeout(thread._timer);
        thread._timer = null;
      }
    },
    game: Mutable(game),
    workspace: Mutable(workspace),
    script: Mutable(scriptObject),
    Instance: Mutable(instanceApi),
    Vector3: Mutable(vector3),
    Color3: Mutable(color3),
    typeof: value => {
      if (value instanceof EngineInstance) return 'Instance';
      if (value && typeof value === 'object' && 'X' in value && 'Y' in value && 'Z' in value) return 'Vector3';
      if (value && typeof value === 'object' && 'R' in value && 'G' in value && 'B' in value) return 'Color3';
      if (value === null || value === undefined) return 'nil';
      return Array.isArray(value) ? 'table' : typeof value;
    },
    setName: name => { if (target) target.Name = name; },
    setColor: color => { if (target) target.Color = color; },
    setPosition: (x, y, z) => { if (target) target.Position = vector3.new(x, y, z); },
    setVisible: visible => { if (target) target.Visible = visible; },
    setTimeOfDay: hour => lighting.setTimeOfDay?.(clamp(hour, 0, 24)),
    setAmbientLight: (color, intensity) => lighting.setAmbientLight?.(colorToHex(color), Number(intensity)),
    setSunIntensity: intensity => lighting.setSunIntensity?.(Number(intensity)),
    setFogColor: color => lighting.setFogColor?.(colorToHex(color)),
    tweenTimeOfDay: (hour, seconds) => lighting.tweenTimeOfDay?.(clamp(hour, 0, 24), Number(seconds)),
    inventory: Mutable({ Add: (name, amount = 1) => inventory.add(String(name), Number(amount) || 1), Remove: (name, amount = 1) => inventory.remove(String(name), Number(amount) || 1), GetCount: name => inventory.count(String(name)), Has: (name, amount = 1) => inventory.has(String(name), Number(amount) || 1) }),
    ui: Mutable({ SetText: (id, value) => ui.setText(String(id), String(value)), SetVisible: (id, value) => ui.setVisible(String(id), Boolean(value)), SetColor: (id, value) => ui.setColor(String(id), colorToHex(value)) }),
    events: Mutable({ OnPickup: callback => events.onPickup(callback) })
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
