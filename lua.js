// PINKORI Studio Luau runtime (WebAssembly).
// Luau Web runs the actual Luau VM in a sandboxed WASM environment.
let runtimeModulePromise;

async function loadRuntime() {
  if (!runtimeModulePromise) {
    runtimeModulePromise = import('https://cdn.jsdelivr.net/gh/xNasuni/luau-web@v1.5.1/dist/luauweb.min.js');
  }
  return runtimeModulePromise;
}

export async function runLuaScript(source, context = {}) {
  const { LuauState } = await loadRuntime();
  if (!LuauState?.createAsync) {
    throw new Error('Luau runtime could not be initialized.');
  }

  const target = context.object;
  const lighting = context.lighting || {};
  const emit = (level, args) => {
    const message = args.map(value => {
      if (typeof value === 'string') return value;
      if (value === null || value === undefined) return 'nil';
      if (typeof value === 'object') {
        try { return JSON.stringify(value); } catch { return String(value); }
      }
      return String(value);
    }).join('\t');
    if (level === 'warn') console.warn('[PINKORI Luau]', message);
    context.log?.(message);
  };
  const wait = seconds => new Promise(resolve => {
    const delay = Math.max(0, Math.min((Number(seconds) || 0) * 1000, 5000));
    setTimeout(resolve, delay);
  });
  const colorArg = value => typeof value === 'number' ? value : String(value ?? '');

  const state = await LuauState.createAsync({
    print: (...args) => emit('print', args),
    warn: (...args) => emit('warn', args),
    wait,
    task: { wait },
    setName: name => { if (target) target.name = String(name); },
    setColor: color => { if (target?.material?.color) target.material.color.set(String(color)); },
    setPosition: (x, y, z) => {
      if (target) target.position.set(Number(x) || 0, Number(y) || 0, Number(z) || 0);
    },
    setVisible: visible => { if (target) target.visible = Boolean(visible); },
    setTimeOfDay: hour => lighting.setTimeOfDay?.(Number(hour) || 0),
    setAmbientLight: (color, intensity) => lighting.setAmbientLight?.(colorArg(color), Number(intensity) || 0),
    setSunIntensity: intensity => lighting.setSunIntensity?.(Number(intensity) || 0),
    setFogColor: color => lighting.setFogColor?.(colorArg(color)),
    tweenTimeOfDay: (hour, duration) => lighting.tweenTimeOfDay?.(Number(hour) || 0, Number(duration) || 0)
  });

  try {
    const compiled = state.loadstring(String(source || ''), 'PINKORI Script', true);
    if (typeof compiled !== 'function') {
      throw new Error('Luau compiler did not return an executable script.');
    }
    await compiled();
    return 'Luau script finished';
  } catch (error) {
    throw new Error(error?.message || String(error));
  }
}
