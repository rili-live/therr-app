module.exports = {
    project: {
        ios: {},
        android: {}, // grouped into "project"
    },
    assets: ['./resources/fonts/'], // stays the same
    dependencies: {
        // Habits does no background work on iOS, so it declares no background modes for this.
        'react-native-background-fetch': {
            platforms: {
                ios: null,
            },
        },
        '@logrocket/react-native': {
            platforms: {
                ios: null, // iOS does not record sessions: main/utilities/sessionRecording.ts
                // android: null, // current version was not working on android. TODO: try again after update
            },
        },
    },
};
