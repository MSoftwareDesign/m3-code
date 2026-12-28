cask "m3-code" do
  version "0.1.68"
  sha256 "76b52a5f6a0be89bc5e76fc110aac8d398f8c281a057bc5da68eb8ec31696766"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
