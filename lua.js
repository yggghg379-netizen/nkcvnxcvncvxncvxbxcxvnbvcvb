// PINKORI Studio Lua 5.3 runtime. Imported only when the user presses Run.
let runtimePromise;
async function loadRuntime() {
  if (!runtimePromise) runtimePromise = import('https://esm.sh/fengari@0.1.4');
  return runtimePromise;
}
export async function runLuaScript(source, context = {}) {
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = await loadRuntime();
  const main = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(main);
  const target = context.object;
  const pushFunction = (name, fn) => {
    lua.lua_pushjsfunction(main, state => {
      try { return fn(state); }
      catch (error) { throw new Error(error?.message || String(error)); }
    });
    lua.lua_setglobal(main, to_luastring(name));
  };
  const argString = (state, index) => {
    const value = lua.lua_tostring(state, index);
    return value ? to_jsstring(value) : '';
  };
  const argNumber = (state, index) => lua.lua_tonumberx(state, index);
  pushFunction('print', state => {
    const parts = [];
    for (let i = 1; i <= lua.lua_gettop(state); i++) {
      const type = lua.lua_type(state, i);
      if (type === lua.LUA_TBOOLEAN) parts.push(lua.lua_toboolean(state, i) ? 'true' : 'false');
      else if (type === lua.LUA_TNIL) parts.push('nil');
      else parts.push(argString(state, i));
    }
    context.log?.(parts.join(' '));
    return 0;
  });
  pushFunction('wait', state => {
    const ms = Math.max(0, Math.min((argNumber(state, 1) || 0) * 1000, 5000));
    lua.lua_pushnumber(state, ms);
    return lua.lua_yield(state, 1);
  });
  pushFunction('setName', state => {
    if (target) target.name = argString(state, 1);
    return 0;
  });
  pushFunction('setColor', state => {
    if (target?.material?.color) target.material.color.set(argString(state, 1));
    return 0;
  });
  pushFunction('setPosition', state => {
    if (target) target.position.set(argNumber(state, 1), argNumber(state, 2), argNumber(state, 3));
    return 0;
  });
  pushFunction('setVisible', state => {
    if (target) target.visible = !!lua.lua_toboolean(state, 1);
    return 0;
  });
  const lighting = context.lighting || {};
  const colorArg = (state, index) => lua.lua_type(state, index) === lua.LUA_TNUMBER ? lua.lua_tonumberx(state, index) : argString(state, index);
  pushFunction('setTimeOfDay', state => { lighting.setTimeOfDay?.(argNumber(state, 1)); return 0; });
  pushFunction('setAmbientLight', state => { lighting.setAmbientLight?.(colorArg(state, 1), argNumber(state, 2)); return 0; });
  pushFunction('setSunIntensity', state => { lighting.setSunIntensity?.(argNumber(state, 1)); return 0; });
  pushFunction('setFogColor', state => { lighting.setFogColor?.(colorArg(state, 1)); return 0; });
  pushFunction('tweenTimeOfDay', state => { lighting.tweenTimeOfDay?.(argNumber(state, 1), argNumber(state, 2)); return 0; });

  const thread = lua.lua_newthread(main);
  const loadStatus = lauxlib.luaL_loadstring(thread, to_luastring(String(source || '')));
  if (loadStatus !== lua.LUA_OK) {
    const message = to_jsstring(lua.lua_tostring(thread, -1) || to_luastring('Lua compile error'));
    lua.lua_close(main);
    throw new Error(message);
  }
  let status = lua.lua_resume(thread, main, 0);
  while (status === lua.LUA_YIELD) {
    const delay = Math.max(0, Math.min(Number(lua.lua_tonumberx(thread, -1)) || 0, 5000));
    lua.lua_settop(thread, 0);
    await new Promise(resolve => setTimeout(resolve, delay));
    status = lua.lua_resume(thread, main, 0);
  }
  if (status !== lua.LUA_OK) {
    const message = to_jsstring(lua.lua_tostring(thread, -1) || to_luastring('Lua runtime error'));
    lua.lua_close(main);
    throw new Error(message);
  }
  lua.lua_close(main);
  return 'Lua script finished';
}
