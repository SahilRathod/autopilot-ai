# YouTube discovery → approved local draft

1. Connect the intended channel on Windows via Desktop OAuth using the existing read-only scope. Open **YouTube accounts → YouTube Discovery**. Search a topic over the last 7 or 30 days. The app shows up to 10 public results in YouTube's view-count order and retrieves their native view counts. The data is on-demand and not cached; there is no derived viral score or background polling.
2. Watch references on YouTube. Bring a local file you recorded, or a separate file you are licensed to edit and publish, including its audio. If your own recording is only on YouTube, use YouTube Studio's download feature for your own upload or Google Takeout. This app does not download YouTube videos. Register the file in Media Studio.
3. Choose **Plan an original draft**, write your own topic, choose the format, and select the registered file. Declare whether it is your recording or a licensed file; licensed sources need a permission/attribution reference. The declaration is stored alongside the draft plan, not verified proof of rights. The search result remains a reference, never a file input.
4. The local worker prepares a draft and suggests clips from the registered file. Review the script, cuts, audio and credits. In the current RC2 UI, press **Refresh** in Approval center if the draft does not appear yet. Approve and render through the existing planner or Media Studio.
5. Review the export; approve a specific private upload on the intended channel. The existing scheduler can start that approved transfer when due. Public scheduling is separate. No upload or publish occurs merely because you found a reference.

The search uses the existing YouTube API project quota. Live search and posting require verification with your own account. This preview does not include automatic remixing, automatic topic selection, license verification, or unattended posting.

References: [YouTube Data API search](https://developers.google.com/youtube/data/reference/rest/v3/search/list), [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies/), [download your own uploads](https://support.google.com/youtube/answer/56100).
