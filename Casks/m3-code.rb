cask "m3-code" do
  version "0.1.101"
  sha256 "989a79b820f5b9fcc55947e03814807697768cd1c9532acfb7fa44185dec65b4"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
