# TherrMobile

## iOS Release Build Tips
Xcode bundles the JavaScript itself during a Release build ("Bundle React Native code and
images" phase), so there is no bundle to create first.

Open XCode and set the build scheme to Therr_release. Set the provisioning file to develop temporarily. Build on a device and verify that the build works and you can run the app. Update the provisioning profile to distribution, then run the archive.