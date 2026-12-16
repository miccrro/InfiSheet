// The installed ComfyUI editor is loaded through InfiSheet's same-origin routes.
export const app = { registerExtension() {} };

export const api = {
  apiURL(path) {
    if (path.startsWith('/view?')) return '/api' + path;
    if (path === '/upload/image') return '/api/h3-director/upload-image';
    if (path === '/object_info/LoraLoader') return '/api/h3-director/lora-info';
    return path.replace(/^\/minimax\/director\//, '/api/h3-director/');
  },
  fetchApi(path, options) {
    return fetch(this.apiURL(path), options);
  },
};
