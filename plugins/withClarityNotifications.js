const { withAndroidColors, withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const { addMetaDataItemToMainApplication, getMainApplicationOrThrow } =
  require('expo/config-plugins').AndroidConfig.Manifest;
const { Colors } = require('expo/config-plugins').AndroidConfig;

function withExactAlarmAndNotificationIcons(config) {
  config = withAndroidManifest(config, (manifestConfig) => {
    const manifest = manifestConfig.modResults;
    const permissions = manifest.manifest['uses-permission'] || [];
    const exactAlarmPerm = 'android.permission.SCHEDULE_EXACT_ALARM';
    const hasExactAlarm = permissions.some(
      (item) => item.$?.['android:name'] === exactAlarmPerm
    );
    if (!hasExactAlarm) {
      permissions.push({ $: { 'android:name': exactAlarmPerm } });
      manifest.manifest['uses-permission'] = permissions;
    }

    const application = getMainApplicationOrThrow(manifest);
    addMetaDataItemToMainApplication(
      application,
      'expo.modules.notifications.large_notification_icon',
      '@drawable/notification_large_icon',
      'resource'
    );

    return manifestConfig;
  });

  config = withAndroidColors(config, (colorsConfig) => {
    colorsConfig.modResults = Colors.assignColorValue(colorsConfig.modResults, {
      name: 'colorPrimary',
      value: '#785600',
    });
    return colorsConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const source = path.resolve(
        modConfig.modRequest.projectRoot,
        'assets/images/notification-large-icon.png'
      );
      if (fs.existsSync(source)) {
        const targetDir = path.resolve(
          modConfig.modRequest.platformProjectRoot,
          'app/src/main/res/drawable-xxxhdpi'
        );
        fs.mkdirSync(targetDir, { recursive: true });
        fs.copyFileSync(source, path.join(targetDir, 'notification_large_icon.png'));
      }
      return modConfig;
    },
  ]);

  return config;
}

module.exports = withExactAlarmAndNotificationIcons;
