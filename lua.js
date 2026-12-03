// PINKORI Studio Lua runtime. Loaded only when a Script is run, never during engine startup.
let runtimePromise;
async function loadRuntime() {
  if (!runtimePromise) runtimePromise = import('https://esm.sh/fengari@0.1.4');
  return runtimePromise;
}
export async function runLuaScript(source, context = {}) {
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = await loadRuntime();
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const target = context.object;
  const pushFunction = (name, fn) => {
    lua.lua_pushjsfunction(L, state => {
      try { return fn(state); }
      catch (error) { throw new Error(error?.message || String(error)); }
    });
    lua.lua_setglobal(L, to_luastring(name));
  };
  const argString = (state, index) => to_jsstring(lua.lua_tostring(state, index) || to_luastring(''));
  const argNumber = (state, index) => lua.lua_tonumber(state, index);
  pushFunction('print', state => {
    const parts = [];
    for (let i = 1; i <= lua.lua_gettop(state); i++) parts.push(argString(state, i));
    context.log?.(parts.join(' '));
    return 0;
  });
  pushFunction('wait', state => 0);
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
  const status = lauxlib.luaL_loadstring(L, to_luastring(String(source || '')));
  if (status !== lua.LUA_OK) {
    const message = to_jsstring(lua.lua_tostring(L, -1) || to_luastring('Lua compile error'));
    lua.lua_close(L);
    throw new Error(message);
  }
  const runStatus = lua.lua_pcall(L, 0, lua.LUA_MULTRET, 0);
  if (runStatus !== lua.LUA_OK) {
    const message = to_jsstring(lua.lua_tostring(L, -1) || to_luastring('Lua runtime error'));
    lua.lua_close(L);
    throw new Error(message);
  }
  lua.lua_close(L);
  return 'Lua script finished';
}
