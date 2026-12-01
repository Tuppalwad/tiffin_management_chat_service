process.env.NODE_ENV = 'test';
process.env.PORT = '5098';
process.env.JWT_SECRET = 'chat_service_test_secret_12345';
process.env.DEFAULT_APP_ID = 'homemade_tiffin';

if (process.env.SILENT_TESTS !== 'false') {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
}
