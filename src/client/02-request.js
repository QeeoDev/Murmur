  /* --------------------------------- 请求 ---------------------------------- */

  function api(path, opts) {
    var options = opts || {};
    var headers = options.headers || {};
    var body = options.body;
    var method = options.method || 'GET';
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (method !== 'GET') headers['x-mm-csrf'] = '1';

    return fetch(path, {
      method: method,
      headers: headers,
      body: body,
      credentials: 'same-origin'
    }).then(function (res) {
      return res.json().catch(function () {
        return { ok: false, error: '网络响应异常' };
      }).then(function (data) {
        if (res.status === 401) {
          showAuth(null);
        }
        if (!res.ok || data.ok === false) {
          var err = new Error(data.error || '请求失败（' + res.status + '）');
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function authRequest(path, payload) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-mm-csrf': '1' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.ok === false) throw new Error(data.error || '请求失败');
        return data;
      });
    });
  }

