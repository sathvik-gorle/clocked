/** Runs before first paint so the stored theme never flashes. */
export const themeScript = `try{var p=localStorage.getItem("clocked.theme")||"dark";if(p==="system")p=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.dataset.theme=p}catch(e){}`;
